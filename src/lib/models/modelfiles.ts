import fs from "node:fs"
import path from "node:path"

import { PATHS } from "~/lib/platform/paths"

import { reverseId } from "./anthropic-id-rewrite"

export type ModelfileEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"

/** A parsed `<name>.Modelfile`: `name` is an alias for the real model `from`. */
export interface Modelfile {
  name: string
  from: string
  /** More names it answers to (`ALIAS`), which may be real model ids. */
  aliases?: Array<string>
  reasoningEffort?: ModelfileEffort
  /** The context window `num_ctx` asks for, in tokens. */
  contextWindow?: number
  file: string
}

export type ParseResult =
  | { ok: true; modelfile: Modelfile }
  | {
      ok: false
      line: number | null
      message: string
      /** The names its `ALIAS` lines claim, even though it doesn't parse: a
       *  broken file still claims them, so it clashes and blocks them. */
      aliases?: Array<string>
    }

const EFFORTS: ReadonlyArray<ModelfileEffort> = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

const UNSUPPORTED_INSTRUCTIONS: ReadonlySet<string> = new Set([
  "SYSTEM",
  "MESSAGE",
  "TEMPLATE",
  "ADAPTER",
  "LICENSE",
  "REQUIRES",
])

const MODELFILE_NAME = /^([A-Z0-9][\w.-]{0,79})\.modelfile$/i

function baseName(file: string): string {
  return file.split(/[\\/]/).pop() ?? file
}

/** The alias name of `file`, or null when it isn't `<valid name>.modelfile`. */
export function modelfileName(file: string): string | null {
  return MODELFILE_NAME.exec(baseName(file))?.[1] ?? null
}

function isEffort(value: string): value is ModelfileEffort {
  return (EFFORTS as ReadonlyArray<string>).includes(value)
}

function fail(line: number | null, message: string): ParseResult {
  return { ok: false, line, message }
}

interface Draft {
  /** The file's own name. */
  name: string
  aliases: Array<string>
  from?: string
  fromLine?: number
  reasoningEffort?: ModelfileEffort
  contextWindow?: number
}

/** `num_ctx` in tokens: a whole number, optionally with `k` (thousand) or
 *  `m` (million). */
const CONTEXT_WINDOW = /^([1-9]\d*)([km]?)$/i

const CONTEXT_UNITS: Readonly<Record<string, number>> = {
  "": 1,
  k: 1000,
  m: 1_000_000,
}

function parseContextWindow(value: string): number | undefined {
  const match = CONTEXT_WINDOW.exec(value)
  if (!match) return undefined
  const [, digits = "", unit = ""] = match
  const tokens = Number(digits) * (CONTEXT_UNITS[unit.toLowerCase()] ?? 1)
  return Number.isSafeInteger(tokens) ? tokens : undefined
}

function applyEffort(draft: Draft, level: string): string | null {
  if (!isEffort(level)) {
    return `reasoning_effort must be one of ${EFFORTS.join(", ")}`
  }
  if (draft.reasoningEffort !== undefined) {
    return "reasoning_effort appears more than once"
  }
  draft.reasoningEffort = level
  return null
}

function applyContextWindow(draft: Draft, value: string): string | null {
  const tokens = parseContextWindow(value)
  if (tokens === undefined) {
    return "num_ctx must be a whole number of tokens, such as 200000, 200k or 1m"
  }
  if (draft.contextWindow !== undefined) return "num_ctx appears more than once"
  draft.contextWindow = tokens
  return null
}

/** Applies one `PARAMETER` line to `draft`; the error message, or null. */
function applyParameter(draft: Draft, args: Array<string>): string | null {
  if (args.length === 0) return "PARAMETER needs a name"
  const [parameter, ...values] = args
  const value = values.join(" ")
  if (parameter === "reasoning_effort") return applyEffort(draft, value)
  if (parameter === "num_ctx") return applyContextWindow(draft, value)
  return `PARAMETER ${parameter} isn't supported yet`
}

/** A `FROM` that names a file, as Ollama allows (weights, a GGUF, a blob in
 *  an `ollama show` export), rather than a model id. */
function isFilePath(from: string): boolean {
  return (
    /^(?:[/~\\]|\.{1,2}[/\\]|[A-Z]:[/\\])/i.test(from)
    || /\.(?:gguf|safetensors|bin)$/i.test(from)
  )
}

function applyFrom(
  draft: Draft,
  args: Array<string>,
  line: number,
): string | null {
  if (draft.from !== undefined) {
    return `FROM appears more than once (first on line ${draft.fromLine})`
  }
  if (args.length === 0) return "FROM needs a model id"
  const from = args.join(" ")
  if (isFilePath(from)) {
    return `FROM "${from}" is a file path; FROM names a Copilot model id`
  }
  draft.from = from
  draft.fromLine = line
  return null
}

/** A name a client can send: what model ids look like, including
 *  `provider/model` and Ollama's `model:tag`. */
const ALIAS_NAME = /^[A-Z0-9][\w.:/-]{0,127}$/i

function applyAlias(draft: Draft, args: Array<string>): string | null {
  if (args.length === 0) return "ALIAS needs a name"
  const alias = args.join(" ")
  if (!ALIAS_NAME.test(alias))
    return `ALIAS "${alias}" isn't a valid model name`
  if (alias === draft.name)
    return `ALIAS "${alias}" is already this file's name`
  if (draft.aliases.includes(alias)) {
    return `ALIAS "${alias}" appears more than once`
  }
  draft.aliases.push(alias)
  return null
}

/** Applies instruction `line` (1-based `lineNumber`) to `draft`; the error
 *  message, or null. */
function applyInstruction(
  draft: Draft,
  line: string,
  lineNumber: number,
): string | null {
  const [word = "", ...args] = line.split(/\s+/)
  const instruction = word.toUpperCase()

  if (instruction === "FROM") return applyFrom(draft, args, lineNumber)
  if (instruction === "PARAMETER") return applyParameter(draft, args)
  if (instruction === "ALIAS") return applyAlias(draft, args)
  if (UNSUPPORTED_INSTRUCTIONS.has(instruction)) {
    return `${instruction} isn't supported yet`
  }
  return `${instruction} isn't a Modelfile instruction`
}

/** Every name an `ALIAS` line in `lines` gives that is a valid name. */
function aliasesIn(lines: ReadonlyArray<string>): Array<string> {
  const aliases: Array<string> = []
  for (const raw of lines) {
    const [word = "", ...args] = raw.trim().split(/\s+/)
    const alias = args.join(" ")
    if (word.toUpperCase() !== "ALIAS" || !ALIAS_NAME.test(alias)) continue
    if (!aliases.includes(alias)) aliases.push(alias)
  }
  return aliases
}

/** `failure` with the aliases the broken file still claims. */
function withAliases(
  failure: ParseResult,
  lines: ReadonlyArray<string>,
): ParseResult {
  const aliases = aliasesIn(lines)
  return aliases.length > 0 && !failure.ok ? { ...failure, aliases } : failure
}

/** Parses the text of the Modelfile at `file`; the name comes from its basename. */
export function parseModelfile(file: string, text: string): ParseResult {
  const name = modelfileName(file)
  if (name === null) {
    return fail(null, `${baseName(file)} isn't a valid Modelfile name`)
  }

  const draft: Draft = { name, aliases: [] }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/)
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (line === "" || line.startsWith("#")) continue
    const message = applyInstruction(draft, line, index + 1)
    if (message !== null) return withAliases(fail(index + 1, message), lines)
  }

  if (draft.from === undefined) {
    return withAliases(fail(null, "FROM is required"), lines)
  }
  return {
    ok: true,
    modelfile: {
      name,
      from: draft.from,
      ...(draft.aliases.length > 0 ? { aliases: draft.aliases } : {}),
      ...(draft.reasoningEffort === undefined ?
        {}
      : { reasoningEffort: draft.reasoningEffort }),
      ...(draft.contextWindow === undefined ?
        {}
      : { contextWindow: draft.contextWindow }),
      file,
    },
  }
}

/** One file in the Modelfile folder and what parsing it gave. */
export interface ModelfileFile {
  file: string
  /** The name its file name gives it. */
  name: string
  result: ParseResult
}

/** A clash: a name more than one file claims, and those files. */
export interface ModelfileClash {
  name: string
  files: ReadonlyArray<string>
}

/** Why no file answers to a name. */
export type BlockedModelfileName =
  /**
   * The file that claims the name is switched off because it clashes with
   * another file over `clash.name` (this name, or another of its names).
   * `byAlias`: the name is claimed by an `ALIAS`, which may stand for a
   * real model id; a file's own name never replaces a real model.
   */
  | {
      reason: "clash"
      clash: ModelfileClash
      byAlias: boolean
    }
  /** The one file that claims it doesn't parse. `byAlias` as above. */
  | {
      reason: "invalid"
      file: string
      failure: Extract<ParseResult, { ok: false }>
      byAlias: boolean
    }

/**
 * The Modelfile folder: the usable files by every name they answer to (file
 * name and `ALIAS`es), the names no file answers to, every file, and the
 * clashes. A file that claims a name another file claims is switched off
 * entirely, along with every other file in that clash: which would win is
 * never decided by order.
 */
export interface ModelfileSet extends ReadonlyMap<string, Modelfile> {
  readonly blocked: ReadonlyMap<string, BlockedModelfileName>
  readonly files: ReadonlyArray<ModelfileFile>
  /** Each file's clashes, by file. */
  readonly clashes: ReadonlyMap<string, ReadonlyArray<ModelfileClash>>
}

export interface ModelfileRegistry {
  current(): ModelfileSet
}

interface Claim {
  name: string
  entry: ModelfileFile
  byAlias: boolean
}

/** The names `entry` answers to: its file name, then its aliases. */
function claimsOf(entry: ModelfileFile): Array<Claim> {
  const { result } = entry
  const aliases =
    result.ok ? (result.modelfile.aliases ?? []) : (result.aliases ?? [])
  // Names are claimed in Copilot's form, as routes look them up: a
  // dash-date name is the same model as its dotted form. One file claims a
  // name once, however it spells it.
  const claims: Array<Claim> = [
    { name: reverseId(entry.name), entry, byAlias: false },
  ]
  for (const alias of aliases) {
    const name = reverseId(alias)
    if (claims.some((claim) => claim.name === name)) continue
    claims.push({ name, entry, byAlias: true })
  }
  return claims
}

/** Every name's claims, in file-name order. */
function claimsByName(
  files: ReadonlyArray<ModelfileFile>,
): Map<string, Array<Claim>> {
  const byName = new Map<string, Array<Claim>>()
  for (const claim of files.flatMap((entry) => claimsOf(entry))) {
    const list = byName.get(claim.name) ?? []
    list.push(claim)
    byName.set(claim.name, list)
  }
  return byName
}

/** Each file's clashes: names it claims that another file claims too. */
function clashesByFile(
  byName: ReadonlyMap<string, ReadonlyArray<Claim>>,
): Map<string, Array<ModelfileClash>> {
  const clashes = new Map<string, Array<ModelfileClash>>()
  for (const [name, claims] of byName) {
    if (claims.length < 2) continue
    const clash = { name, files: claims.map((claim) => claim.entry.file) }
    for (const claim of claims) {
      const list = clashes.get(claim.entry.file) ?? []
      list.push(clash)
      clashes.set(claim.entry.file, list)
    }
  }
  return clashes
}

/** A `ModelfileSet` from parsed files, in file-name order. */
export function modelfileSet(
  files: ReadonlyArray<ModelfileFile>,
): ModelfileSet {
  const byName = claimsByName(files)
  const clashes = clashesByFile(byName)
  const usable = new Map<string, Modelfile>()
  const blocked = new Map<string, BlockedModelfileName>()
  for (const [name, claims] of byName) {
    const byAlias = claims.some((claim) => claim.byAlias)
    const own = claims.length > 1 ? claims : undefined
    const [first] = claims
    const clash =
      own ?
        { name, files: own.map((claim) => claim.entry.file) }
      : clashes.get(first.entry.file)?.[0]
    if (clash) {
      blocked.set(name, { reason: "clash", clash, byAlias })
    } else if (first.entry.result.ok) {
      usable.set(name, first.entry.result.modelfile)
    } else {
      blocked.set(name, {
        reason: "invalid",
        file: first.entry.file,
        failure: first.entry.result,
        byAlias,
      })
    }
  }
  return Object.assign(usable, { blocked, files, clashes })
}

interface CacheEntry {
  mtimeMs: number
  result: ParseResult
}

function listFiles(dir: string): Array<string> {
  try {
    return fs.readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** Reads and parses `file`; null when it vanished or can't be read. */
function loadEntry(file: string, previous?: CacheEntry): CacheEntry | null {
  try {
    const { mtimeMs } = fs.statSync(file)
    if (previous?.mtimeMs === mtimeMs) return previous
    return {
      mtimeMs,
      result: parseModelfile(file, fs.readFileSync(file, "utf8")),
    }
  } catch {
    return null
  }
}

/**
 * A directory of Modelfiles, rescanned lazily: `current()` looks at the
 * folder at most once per `minRescanMs` and reparses only files whose mtime
 * changed. It returns the same set object until something in the folder
 * changes, so callers can cache by identity.
 */
export function createModelfileRegistry(options: {
  dir: string
  minRescanMs?: number
  now?: () => number
}): ModelfileRegistry {
  const { dir, minRescanMs = 1000, now = Date.now } = options
  const cache = new Map<string, CacheEntry>()
  let loaded: ModelfileSet = modelfileSet([])
  let lastScan: number | undefined

  function rescan(): ModelfileSet {
    const seen = new Map<string, CacheEntry>()
    const files: Array<ModelfileFile> = []
    let changed = false
    for (const entry of listFiles(dir)) {
      const name = modelfileName(entry)
      if (name === null) continue
      const file = path.join(dir, entry)
      const previous = cache.get(file)
      const next = loadEntry(file, previous)
      if (next === null) continue
      if (next !== previous) changed = true
      seen.set(file, next)
      files.push({ file, name, result: next.result })
    }
    if (seen.size !== cache.size) changed = true
    cache.clear()
    for (const [file, entry] of seen) cache.set(file, entry)
    return changed ? modelfileSet(files) : loaded
  }

  return {
    current() {
      const at = now()
      if (lastScan === undefined || at - lastScan >= minRescanMs) {
        lastScan = at
        loaded = rescan()
      }
      return loaded
    },
  }
}

let processRegistry: ModelfileRegistry | undefined

/** The Modelfiles in `<app dir>/models`, as of the last rescan. */
export function modelfiles(): ModelfileSet {
  processRegistry ??= createModelfileRegistry({
    dir: path.join(PATHS.APP_DIR, "models"),
  })
  return processRegistry.current()
}

/** Test seam: swap the process registry; `undefined` restores the default. */
export function __setModelfileRegistryForTests(
  registry: ModelfileRegistry | undefined,
): void {
  processRegistry = registry
}
