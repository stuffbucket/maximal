import consola from "consola"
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

/** A parsed `<name>.Modelfile`: `name` is an alias for the real model `from`. */
export interface Modelfile {
  name: string
  from: string
  reasoningEffort?: ModelfileEffort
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
  reasoningEffort?: ModelfileEffort
}

/** Applies one `PARAMETER` line to `draft`; the error message, or null. */
function applyParameter(draft: Draft, args: Array<string>): string | null {
  if (args.length === 0) return "PARAMETER needs a name"
  const [parameter, ...values] = args
  if (parameter !== "reasoning_effort") {
    return `PARAMETER ${parameter} isn't supported yet`
  }
  const level = values.join(" ")
  if (!isEffort(level)) {
    return `reasoning_effort must be one of ${EFFORTS.join(", ")}`
  }
  if (draft.reasoningEffort !== undefined) {
    return "reasoning_effort appears more than once"
  }
  draft.reasoningEffort = level
  return null
}

/** Applies one instruction line to `draft`; the error message, or null. */
function applyInstruction(draft: Draft, line: string): string | null {
  const [word = "", ...args] = line.split(/\s+/)
  const instruction = word.toUpperCase()

  if (instruction === "FROM") {
    if (draft.from !== undefined) return "FROM appears more than once"
    if (args.length === 0) return "FROM needs a model id"
    draft.from = args.join(" ")
    return null
  }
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
    const message = applyInstruction(draft, line)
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
      file,
    },
  }
}

export interface ModelfileRegistry {
  current(): ReadonlyMap<string, Modelfile>
}

interface CacheEntry {
  mtimeMs: number
  result: ParseResult
}

function describeFailure(
  file: string,
  failure: Extract<ParseResult, { ok: false }>,
): string {
  const where = failure.line === null ? "" : ` line ${failure.line}`
  return `Modelfile ${file}${where}: ${failure.message}`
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
    const result = parseModelfile(file, fs.readFileSync(file, "utf8"))
    if (!result.ok) consola.warn(describeFailure(file, result))
    return { mtimeMs, result }
  } catch {
    return null
  }
}

/**
 * A directory of Modelfiles, rescanned lazily: `current()` looks at the
 * folder at most once per `minRescanMs` and reparses only files whose mtime
 * changed. A broken file is skipped and warned about once per version.
 */
export function createModelfileRegistry(options: {
  dir: string
  minRescanMs?: number
  now?: () => number
}): ModelfileRegistry {
  const { dir, minRescanMs = 1000, now = Date.now } = options
  const cache = new Map<string, CacheEntry>()
  let loaded: ReadonlyMap<string, Modelfile> = new Map()
  let lastScan: number | undefined

  function rescan(): ReadonlyMap<string, Modelfile> {
    const seen = new Map<string, CacheEntry>()
    const found = new Map<string, Modelfile>()
    for (const entry of listFiles(dir)) {
      if (modelfileName(entry) === null) continue
      const file = path.join(dir, entry)
      const next = loadEntry(file, cache.get(file))
      if (next === null) continue
      seen.set(file, next)
      if (next.result.ok && !found.has(next.result.modelfile.name)) {
        found.set(next.result.modelfile.name, next.result.modelfile)
      }
    }
    cache.clear()
    for (const [file, entry] of seen) cache.set(file, entry)
    return found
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
export function modelfiles(): ReadonlyMap<string, Modelfile> {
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
