/**
 * The Modelfile folder as the Settings API and its events show it, and the
 * one way Maximal itself changes it (a PUT): move a file in or out of
 * `models/disabled/`. Maximal never writes or deletes a Modelfile.
 */

import fs from "node:fs"
import path from "node:path"

import type {
  ModelfileEntry,
  ModelfilesListResponse,
} from "~/lib/config/settings-types"

import { settingsEventBus } from "~/lib/config/settings-events"
import { subscribeModelCatalogChanged } from "~/lib/runtime-state/state"

import { currentModelfileStatuses } from "./modelfile-status"
import {
  modelfileName,
  modelfilesFolder,
  parseModelfile,
  refreshModelfiles,
  subscribeModelfiles,
} from "./modelfiles"

const DISABLED = "disabled"

function disabledFolder(): string {
  return path.join(modelfilesFolder(), DISABLED)
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return ""
  }
}

/** The Modelfiles directly in `dir`, by name. */
function filesIn(dir: string): Array<{ name: string; file: string }> {
  let entries: Array<string>
  try {
    entries = fs.readdirSync(dir).sort()
  } catch {
    return []
  }
  return entries.flatMap((entry) => {
    const name = modelfileName(entry)
    return name === null ? [] : [{ name, file: path.join(dir, entry) }]
  })
}

/** `*` and `?` glob over names; anything else is literal. A linear
 *  wildcard match, not a regular expression, so no glob can make it
 *  backtrack for seconds. */
function globMatcher(glob: string): (name: string) => boolean {
  return (name) => {
    let g = 0
    let n = 0
    let star = -1
    let mark = 0
    while (n < name.length) {
      if (g < glob.length && (glob[g] === "?" || glob[g] === name[n])) {
        g += 1
        n += 1
      } else if (g < glob.length && glob[g] === "*") {
        star = g
        g += 1
        mark = n
      } else if (star === -1) {
        return false
      } else {
        // Let the last `*` take one more character and try again.
        g = star + 1
        mark += 1
        n = mark
      }
    }
    while (glob[g] === "*") g += 1
    return g === glob.length
  }
}

/** The names a file's `ALIAS` lines claim, whether or not it parses. */
function aliasesOf(file: string, text: string): Array<string> {
  const result = parseModelfile(file, text)
  return (result.ok ? result.modelfile.aliases : result.aliases) ?? []
}

function disabledEntry(name: string, file: string): ModelfileEntry {
  const text = readText(file)
  const result = parseModelfile(file, text)
  return {
    name,
    file,
    disabled: true,
    text,
    aliases: (result.ok ? result.modelfile.aliases : result.aliases) ?? [],
    state: "disabled",
    ...(result.ok ?
      {
        from: result.modelfile.from,
        policy: result.modelfile.onUnsupported ?? "warn",
      }
    : {
        reason:
          result.line === null ?
            result.message
          : `line ${result.line}: ${result.message}`,
      }),
  }
}

/** Every Modelfile whose name matches `glob`, enabled ones first. */
export function listModelfiles(glob = "*"): ModelfilesListResponse {
  const matches = globMatcher(glob)
  const enabled: Array<ModelfileEntry> = currentModelfileStatuses()
    .filter((status) => matches(status.name))
    .map((status) => {
      const text = readText(status.file)
      return {
        name: status.name,
        file: status.file,
        disabled: false,
        text,
        aliases: aliasesOf(status.file, text),
        state: status.state,
        ...(status.reason === undefined ? {} : { reason: status.reason }),
        ...(status.warnings ? { warnings: status.warnings } : {}),
        ...(status.policy ? { policy: status.policy } : {}),
        ...(status.from === undefined ? {} : { from: status.from }),
      }
    })
  const disabled = filesIn(disabledFolder())
    .filter(({ name }) => matches(name))
    .map(({ name, file }) => disabledEntry(name, file))
  return { folder: modelfilesFolder(), files: [...enabled, ...disabled] }
}

export type ModelfileUpdateResult =
  | { ok: true; entry: ModelfileEntry }
  | { ok: false; status: 400 | 404 | 409; message: string }

function entryFor(name: string): ModelfileEntry | undefined {
  return listModelfiles(name).files.find((entry) => entry.name === name)
}

/** The file in `dir` whose name matches ignoring case: on a case-insensitive
 *  disk (macOS, Windows) `Foo.Modelfile` and `foo.Modelfile` are one file. */
function fileNamed(
  dir: string,
  name: string,
): { name: string; file: string } | undefined {
  const lower = name.toLowerCase()
  return filesIn(dir).find((f) => f.name.toLowerCase() === lower)
}

/** Errors that mean the file system can't make a hard link here. */
const NO_HARD_LINKS = new Set([
  "EPERM",
  "ENOTSUP",
  "EOPNOTSUPP",
  "EXDEV",
  "ENOSYS",
  "EMLINK",
])

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

/**
 * Moves `from` to `to` without ever replacing a file at `to`: a hard link
 * then an unlink, which fails with EEXIST when `to` exists, however late it
 * appeared. (A crash between the two leaves both names, never a loss.)
 * Where hard links can't be made, and for a symbolic link (a hard link would
 * follow it), it checks then renames. "exists" when `to` was there.
 */
export function moveWithoutReplacing(
  from: string,
  to: string,
): "moved" | "exists" {
  if (!fs.lstatSync(from).isSymbolicLink()) {
    try {
      fs.linkSync(from, to)
      fs.unlinkSync(from)
      return "moved"
    } catch (error) {
      if (errorCode(error) === "EEXIST") return "exists"
      if (!NO_HARD_LINKS.has(errorCode(error) ?? "")) throw error
    }
  }
  if (fs.existsSync(to)) return "exists"
  fs.renameSync(from, to)
  return "moved"
}

/** Makes `dir`; false when something that isn't a folder has its name. */
function ensureFolder(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (error) {
    if (errorCode(error) !== "EEXIST") throw error
  }
  return fs.statSync(dir).isDirectory()
}

/**
 * Moves `name`'s file out of `models/disabled/` (`enabled: true`) or into it
 * (`false`); already there is a no-op. Never replaces another file: a move
 * onto a file of the same name, ignoring case, in the other folder is
 * refused (409), even one that appears while it moves. Then rereads the
 * folder, so the returned entry and every route see the change at once.
 * Files are written by hand; this only moves them.
 */
export function updateModelfile(
  name: string,
  { enabled }: { enabled: boolean },
): ModelfileUpdateResult {
  if (modelfileName(`${name}.Modelfile`) !== name) {
    return {
      ok: false,
      status: 400,
      message: `"${name}" isn't a valid Modelfile name: a letter or digit, then letters, digits, _, . or -, up to 80 characters`,
    }
  }
  const inEnabled = filesIn(modelfilesFolder()).find((f) => f.name === name)
  const inDisabled = filesIn(disabledFolder()).find((f) => f.name === name)
  const from = enabled ? inDisabled : inEnabled
  if (from) {
    const dir = enabled ? modelfilesFolder() : disabledFolder()
    const action = enabled ? "enabled" : "disabled"
    const there = fileNamed(dir, name)
    if (there) {
      return {
        ok: false,
        status: 409,
        message: `"${name}" can't be ${action}: ${there.file} is already there. Rename or remove one of them.`,
      }
    }
    if (!ensureFolder(dir)) {
      return {
        ok: false,
        status: 409,
        message: `"${name}" can't be ${action}: ${dir} exists and isn't a folder.`,
      }
    }
    const to = path.join(dir, path.basename(from.file))
    if (moveWithoutReplacing(from.file, to) === "exists") {
      return {
        ok: false,
        status: 409,
        message: `"${name}" can't be ${action}: ${to} is already there. Rename or remove one of them.`,
      }
    }
  }
  refreshModelfiles()
  // Publish here too: the registry only reports a change against what it
  // last read, which may predate the move. Repeats are dropped in publish().
  publish()
  const entry = entryFor(name)
  return entry ?
      { ok: true, entry }
    : { ok: false, status: 404, message: `No Modelfile named "${name}".` }
}

let unsubscribe: Array<() => void> | undefined
let lastPublished: string | undefined

/** Sends the folder's current state, unless nobody listens or it is what
 *  was sent last (a catalog refresh that changed nothing, or a move the
 *  folder watch reports again). */
function publish(): void {
  if (!unsubscribe || !settingsEventBus.hasSubscribers("modelfiles.changed")) {
    // Whoever listens next hasn't seen the last event: send the next one.
    lastPublished = undefined
    return
  }
  const list = listModelfiles()
  const json = JSON.stringify(list)
  if (json === lastPublished) return
  lastPublished = json
  settingsEventBus.publish("modelfiles.changed", list)
}

/**
 * Publishes `modelfiles.changed` whenever the folder or the model catalog
 * changes, so the Settings screen follows without polling. Safe to call
 * more than once.
 */
export function startModelfileEvents(): void {
  if (unsubscribe) return
  unsubscribe = [
    subscribeModelfiles(publish),
    subscribeModelCatalogChanged(publish),
  ]
}

/** Test seam: stop publishing. */
export function __stopModelfileEventsForTests(): void {
  for (const stop of unsubscribe ?? []) stop()
  unsubscribe = undefined
  lastPublished = undefined
}
