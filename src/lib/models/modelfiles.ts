import fs from "node:fs"
import path from "node:path"

import { PATHS } from "~/lib/platform/paths"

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
  reasoningEffort?: ModelfileEffort
  /** The context window `num_ctx` asks for, in tokens. */
  contextWindow?: number
  file: string
}

export type ParseResult =
  | { ok: true; modelfile: Modelfile }
  | { ok: false; line: number | null; message: string }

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
  if (UNSUPPORTED_INSTRUCTIONS.has(instruction)) {
    return `${instruction} isn't supported yet`
  }
  return `${instruction} isn't a Modelfile instruction`
}

/** Parses the text of the Modelfile at `file`; the name comes from its basename. */
export function parseModelfile(file: string, text: string): ParseResult {
  const name = modelfileName(file)
  if (name === null) {
    return fail(null, `${baseName(file)} isn't a valid Modelfile name`)
  }

  const draft: Draft = {}
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/)
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim()
    if (line === "" || line.startsWith("#")) continue
    const message = applyInstruction(draft, line, index + 1)
    if (message !== null) return fail(index + 1, message)
  }

  if (draft.from === undefined) return fail(null, "FROM is required")
  return {
    ok: true,
    modelfile: {
      name,
      from: draft.from,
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

/** Why no file answers to a name. */
export type BlockedModelfileName =
  /** Several files claim the name, so none of them is used. */
  | { reason: "duplicate"; files: ReadonlyArray<string> }
  /** The one file that claims it doesn't parse. */
  | {
      reason: "invalid"
      file: string
      failure: Extract<ParseResult, { ok: false }>
    }

/**
 * The Modelfile folder: the usable files by name, the names no file answers
 * to, and every file. A name claimed by two files is blocked for both:
 * which one would win is never decided by order.
 */
export interface ModelfileSet extends ReadonlyMap<string, Modelfile> {
  readonly blocked: ReadonlyMap<string, BlockedModelfileName>
  readonly files: ReadonlyArray<ModelfileFile>
}

export interface ModelfileRegistry {
  current(): ModelfileSet
}

/** A `ModelfileSet` from parsed files, in file-name order. */
export function modelfileSet(
  files: ReadonlyArray<ModelfileFile>,
): ModelfileSet {
  const byName = new Map<string, Array<ModelfileFile>>()
  for (const entry of files) {
    const claimants = byName.get(entry.name) ?? []
    claimants.push(entry)
    byName.set(entry.name, claimants)
  }
  const usable = new Map<string, Modelfile>()
  const blocked = new Map<string, BlockedModelfileName>()
  for (const [name, claimants] of byName) {
    const [only] = claimants
    if (claimants.length > 1) {
      blocked.set(name, {
        reason: "duplicate",
        files: claimants.map((claimant) => claimant.file),
      })
    } else if (only.result.ok) {
      usable.set(name, only.result.modelfile)
    } else {
      blocked.set(name, {
        reason: "invalid",
        file: only.file,
        failure: only.result,
      })
    }
  }
  return Object.assign(usable, { blocked, files })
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
