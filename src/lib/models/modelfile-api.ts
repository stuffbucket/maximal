/**
 * The Modelfile folder as the Settings API and its events show it, and the
 * one way Maximal itself changes it (a PUT): write a file's text, or move
 * it in or out of `models/disabled/`. Maximal never deletes a file.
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

/** `*` and `?` glob over names; anything else is literal. */
function globMatcher(glob: string): (name: string) => boolean {
  const source = glob
    .replaceAll(/[\\^$.+()[\]{}|]/g, String.raw`\$&`)
    .replaceAll("*", ".*")
    .replaceAll("?", ".")
  const pattern = new RegExp(`^${source}$`)
  return (name) => pattern.test(name)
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

/** Names are compared ignoring case: on a case-insensitive disk (macOS,
 *  Windows) `Foo.Modelfile` and `foo.Modelfile` are the same file. */
function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function fileNamed(
  dir: string,
  name: string,
): { name: string; file: string } | undefined {
  return filesIn(dir).find((f) => sameName(f.name, name))
}

interface Place {
  name: string
  file: string
  disabled: boolean
}

/** Where `name`'s file is now (ignoring case): enabled, disabled, or nowhere. */
function locate(name: string): Place | undefined {
  const enabled = fileNamed(modelfilesFolder(), name)
  if (enabled) return { ...enabled, disabled: false }
  const disabled = fileNamed(disabledFolder(), name)
  return disabled ? { ...disabled, disabled: true } : undefined
}

type Refusal = Extract<ModelfileUpdateResult, { ok: false }>

/** Why `name` can't be written or moved as asked, before anything changes. */
function refusal(
  name: string,
  place: Place | undefined,
  update: { text?: string; enabled?: boolean },
): Refusal | undefined {
  if (modelfileName(`${name}.Modelfile`) !== name) {
    return {
      ok: false,
      status: 400,
      message: `"${name}" isn't a valid Modelfile name: a letter or digit, then letters, digits, _, . or -, up to 80 characters`,
    }
  }
  if (place && place.name !== name) {
    return {
      ok: false,
      status: 409,
      message: `A Modelfile named "${place.name}" already exists, and names that differ only in case can't both exist. Use "${place.name}".`,
    }
  }
  if (update.enabled === undefined) return undefined
  if (!place && update.text === undefined) {
    return { ok: false, status: 404, message: `No Modelfile named "${name}".` }
  }
  if (place && place.disabled === update.enabled) {
    const dir = update.enabled ? modelfilesFolder() : disabledFolder()
    const there = fileNamed(dir, name)
    if (there) {
      return {
        ok: false,
        status: 409,
        message: `"${name}" can't be ${update.enabled ? "enabled" : "disabled"}: ${there.file} is already there. Rename or remove one of them.`,
      }
    }
  }
  return undefined
}

/**
 * Writes `text` to `name`'s file (creating it when missing, as enabled
 * unless `enabled` is false) after checking that it parses, and/or moves
 * the file in or out of `models/disabled/`. Never replaces another file:
 * a name that differs only in case, or a move onto a file already in the
 * other folder, is refused before anything changes. Then rereads the
 * folder, so the returned entry and every route see the change at once.
 */
export function updateModelfile(
  name: string,
  update: { text?: string; enabled?: boolean },
): ModelfileUpdateResult {
  let place = locate(name)
  const refused = refusal(name, place, update)
  if (refused) return refused
  if (update.text !== undefined) {
    const target =
      place?.file
      ?? path.join(
        update.enabled === false ? disabledFolder() : modelfilesFolder(),
        `${name}.Modelfile`,
      )
    const parsed = parseModelfile(target, update.text)
    if (!parsed.ok) {
      const where = parsed.line === null ? "" : ` (line ${parsed.line})`
      return {
        ok: false,
        status: 400,
        message: `${parsed.message}${where}. Nothing was written.`,
      }
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, update.text)
    place = {
      name,
      file: target,
      disabled: path.dirname(target) === disabledFolder(),
    }
  }
  if (
    place
    && update.enabled !== undefined
    && place.disabled === update.enabled
  ) {
    const dir = update.enabled ? modelfilesFolder() : disabledFolder()
    fs.mkdirSync(dir, { recursive: true })
    fs.renameSync(place.file, path.join(dir, path.basename(place.file)))
  }
  refreshModelfiles()
  // A change inside models/disabled/ doesn't change the loaded set, so the
  // registry's subscribers don't hear of it; publish here as well.
  publish()
  const entry = entryFor(name)
  return entry ?
      { ok: true, entry }
    : { ok: false, status: 404, message: `No Modelfile named "${name}".` }
}

let unsubscribe: Array<() => void> | undefined
let lastPublished: string | undefined

/** Sends the folder's current state, unless nobody listens or it is what
 *  was sent last (a catalog refresh that changed nothing, or a PUT the
 *  folder watch reports again). */
function publish(): void {
  if (!unsubscribe || !settingsEventBus.hasSubscribers("modelfiles.changed")) {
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
