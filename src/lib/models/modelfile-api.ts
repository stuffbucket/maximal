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

function disabledEntry(name: string, file: string): ModelfileEntry {
  const text = readText(file)
  const result = parseModelfile(file, text)
  return {
    name,
    file,
    disabled: true,
    text,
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
    .map((status) => ({
      name: status.name,
      file: status.file,
      disabled: false,
      text: readText(status.file),
      state: status.state,
      ...(status.reason === undefined ? {} : { reason: status.reason }),
      ...(status.warnings ? { warnings: status.warnings } : {}),
      ...(status.policy ? { policy: status.policy } : {}),
      ...(status.from === undefined ? {} : { from: status.from }),
    }))
  const disabled = filesIn(disabledFolder())
    .filter(({ name }) => matches(name))
    .map(({ name, file }) => disabledEntry(name, file))
  return { folder: modelfilesFolder(), files: [...enabled, ...disabled] }
}

export type ModelfileUpdateResult =
  | { ok: true; entry: ModelfileEntry }
  | { ok: false; status: 400 | 404; message: string }

function entryFor(name: string): ModelfileEntry | undefined {
  return listModelfiles(name).files.find((entry) => entry.name === name)
}

/** Where `name`'s file is now: enabled, disabled, or nowhere. */
function locate(name: string): { file: string; disabled: boolean } | undefined {
  const enabled = filesIn(modelfilesFolder()).find((f) => f.name === name)
  if (enabled) return { file: enabled.file, disabled: false }
  const disabled = filesIn(disabledFolder()).find((f) => f.name === name)
  return disabled ? { file: disabled.file, disabled: true } : undefined
}

/**
 * Writes `text` to `name`'s file (creating it when missing, as enabled
 * unless `enabled` is false) after checking that it parses, and/or moves
 * the file in or out of `models/disabled/`. Then rereads the folder, so the
 * returned entry and every route see the change at once.
 */
export function updateModelfile(
  name: string,
  update: { text?: string; enabled?: boolean },
): ModelfileUpdateResult {
  if (modelfileName(`${name}.Modelfile`) !== name) {
    return {
      ok: false,
      status: 400,
      message: `"${name}" isn't a valid Modelfile name: a letter or digit, then letters, digits, _, . or -, up to 80 characters`,
    }
  }
  let place = locate(name)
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
      file: target,
      disabled: path.dirname(target) === disabledFolder(),
    }
  }
  if (update.enabled !== undefined) {
    if (!place) {
      return {
        ok: false,
        status: 404,
        message: `No Modelfile named "${name}".`,
      }
    }
    if (place.disabled === update.enabled) {
      const dir = update.enabled ? modelfilesFolder() : disabledFolder()
      const target = path.join(dir, path.basename(place.file))
      fs.mkdirSync(dir, { recursive: true })
      fs.renameSync(place.file, target)
    }
  }
  refreshModelfiles()
  const entry = entryFor(name)
  return entry ?
      { ok: true, entry }
    : { ok: false, status: 404, message: `No Modelfile named "${name}".` }
}

let unsubscribe: Array<() => void> | undefined

function publish(): void {
  settingsEventBus.publish("modelfiles.changed", listModelfiles())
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
}
