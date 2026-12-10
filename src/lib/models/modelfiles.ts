import consola from "consola"
import fs from "node:fs"
import path from "node:path"

import { PATHS } from "~/lib/platform/paths"

import { reverseId } from "./anthropic-id-rewrite"
import {
  type Modelfile,
  modelfileName,
  parseModelfile,
  type ParseResult,
} from "./modelfile-parse"

export {
  type Modelfile,
  type ModelfileEffort,
  type ModelfileMessage,
  modelfileName,
  type ModelfileOptions,
  type ModelfilePolicy,
  parseModelfile,
  type ParseResult,
} from "./modelfile-parse"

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
  /** The set as last read. */
  current(): ModelfileSet
  /** Reads the folder now; listeners hear about a change. */
  refresh?(): ModelfileSet
  /** Calls `listener` after a read that changed the set. */
  subscribe?(listener: () => void): () => void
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
  size: number
  result: ParseResult
  /** It couldn't be read: shown as invalid, with why. */
  unreadable?: true
}

function listFiles(dir: string): Array<string> {
  try {
    return fs.readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** Opened without waiting: a FIFO named `*.Modelfile` must not block the
 *  proxy until something writes to it. (Windows has no O_NONBLOCK; `|`
 *  treats its undefined as 0.) */
const OPEN_FLAGS = fs.constants.O_RDONLY | fs.constants.O_NONBLOCK

/** Reads and parses `file`; null when it vanished or isn't a regular file
 *  (a folder or a FIFO). A file that can't be read is an invalid entry
 *  saying so (`unreadable` hears why), so it shows in Settings instead of
 *  disappearing. The mtime, size and text come from one open handle, so they
 *  describe the same file even if it is replaced meanwhile. */
function loadEntry(
  file: string,
  previous: CacheEntry | undefined,
  unreadable: (error: unknown) => void,
): CacheEntry | null {
  let fd: number | undefined
  try {
    fd = fs.openSync(file, OPEN_FLAGS)
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) return null
    const { mtimeMs, size } = stat
    if (previous?.mtimeMs === mtimeMs && previous.size === size) {
      return previous
    }
    return {
      mtimeMs,
      size,
      result: parseModelfile(file, fs.readFileSync(fd, "utf8")),
    }
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === "ENOENT") return null
    unreadable(error)
    const message = `the file can't be read (${code ?? String(error)})`
    if (
      previous?.unreadable
      && !previous.result.ok
      && previous.result.message === message
    ) {
      return previous
    }
    return {
      mtimeMs: Number.NaN,
      size: Number.NaN,
      result: { ok: false, line: null, message },
      unreadable: true,
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

/** How long a burst of file events (one save can write several times) is
 *  gathered into one read. */
const WATCH_DEBOUNCE_MS = 200

/**
 * A directory of Modelfiles. It reparses only files whose mtime changed and
 * returns the same set object until something in the folder changes, so
 * callers can cache by identity.
 *
 * With `watch`, the folder is created if missing, read once, and read again
 * when it changes (a debounced file-system watch) or on `refresh()`, which
 * runs on every model list and at each new client session too. Without
 * `watch` (tests), `current()` rereads the folder at most once per
 * `minRescanMs`.
 */
export function createModelfileRegistry(options: {
  dir: string
  watch?: boolean
  minRescanMs?: number
  now?: () => number
}): ModelfileRegistry {
  // A monotonic clock: a wall clock set back would stop rescans.
  const { dir, watch = false, now = () => performance.now() } = options
  const minRescanMs = watch ? Infinity : (options.minRescanMs ?? 1000)
  const cache = new Map<string, CacheEntry>()
  /** Files already logged as unreadable, so each is logged once. */
  const unreadable = new Set<string>()
  const listeners = new Set<() => void>()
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
      const next = loadEntry(file, previous, (error) => {
        if (unreadable.has(file)) return
        unreadable.add(file)
        consola.warn(`Couldn't read the Modelfile ${file}:`, error)
      })
      if (next === null) continue
      if (!next.unreadable) unreadable.delete(file)
      if (next !== previous) changed = true
      seen.set(file, next)
      files.push({ file, name, result: next.result })
    }
    if (seen.size !== cache.size) changed = true
    cache.clear()
    for (const [file, entry] of seen) cache.set(file, entry)
    return changed ? modelfileSet(files) : loaded
  }

  function read(): ModelfileSet {
    lastScan = now()
    const next = rescan()
    if (next !== loaded) {
      loaded = next
      for (const listener of listeners) {
        // One listener's failure must not fail the request that read the
        // folder, escape the watch's timer, or keep the others from hearing.
        try {
          listener()
        } catch (error) {
          consola.warn("A Modelfile listener failed:", error)
        }
      }
    }
    return loaded
  }

  if (watch) startWatching(dir, read)

  return {
    current() {
      if (lastScan === undefined || now() - lastScan >= minRescanMs) read()
      return loaded
    },
    refresh: read,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Calls `read` when `dir` changes, through a debounced watch that doesn't
 *  keep the process alive. Where the folder can't be watched, model lists
 *  and new sessions still reread it. */
function startWatching(dir: string, read: () => unknown): void {
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (error) {
    consola.warn(`Couldn't create the Modelfile folder ${dir}:`, error)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(read, WATCH_DEBOUNCE_MS)
    timer.unref()
  }
  const unwatched = () => {
    consola.info(
      `Can't watch ${dir} for changes; Modelfiles are reread on each model list and new session instead.`,
    )
  }
  try {
    const watcher = fs.watch(dir, { persistent: false }, soon)
    watcher.on("error", () => {
      watcher.close()
      unwatched()
    })
  } catch {
    unwatched()
  }
}

let processRegistry: ModelfileRegistry | undefined

/** The folder Modelfiles are read from: `<app dir>/models`. */
export function modelfilesFolder(): string {
  return path.join(PATHS.APP_DIR, "models")
}

function processModelfiles(): ModelfileRegistry {
  processRegistry ??= createModelfileRegistry({
    dir: modelfilesFolder(),
    watch: true,
  })
  return processRegistry
}

/** The Modelfiles in `<app dir>/models`, as of the last read. */
export function modelfiles(): ModelfileSet {
  return processModelfiles().current()
}

/** Reads the folder now (after Maximal itself changed a file). */
export function refreshModelfiles(): ModelfileSet {
  const registry = processModelfiles()
  return registry.refresh?.() ?? registry.current()
}

/** Client sessions already seen, newest last; bounded so it can't grow. */
const seenSessions = new Set<string>()
const MAX_SEEN_SESSIONS = 1000

/**
 * Rereads the folder the first time a client session is seen (a new
 * conversation, or one after `/clear`), so changes are picked up at a
 * natural boundary even where the folder can't be watched.
 */
export function noteClientSession(sessionId: string | undefined): void {
  if (!sessionId || seenSessions.has(sessionId)) return
  seenSessions.add(sessionId)
  if (seenSessions.size > MAX_SEEN_SESSIONS) {
    const oldest = seenSessions.values().next().value
    if (oldest !== undefined) seenSessions.delete(oldest)
  }
  refreshModelfiles()
}

/** Calls `listener` whenever the folder's Modelfiles change. */
export function subscribeModelfiles(listener: () => void): () => void {
  return processModelfiles().subscribe?.(listener) ?? (() => undefined)
}

/** Test seam: swap the process registry; `undefined` restores the default. */
export function __setModelfileRegistryForTests(
  registry: ModelfileRegistry | undefined,
): void {
  processRegistry = registry
}
