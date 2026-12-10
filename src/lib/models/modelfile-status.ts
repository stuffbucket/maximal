import consola from "consola"
import path from "node:path"

import type { Model } from "~/services/copilot/get-models"

import { notifyUser } from "~/lib/notify/notify-user"
import { state, subscribeModelCatalogChanged } from "~/lib/runtime-state/state"

import { reverseId } from "./anthropic-id-rewrite"
import { modelfileUnusableReason, resolveModelMapping } from "./model-mapping"
import { modelfileWarnings, refusalsVersion } from "./modelfile-apply"
import { contextLookupVersion } from "./modelfile-context"
import {
  type ModelfileFile,
  type ModelfileSet,
  modelfiles,
  subscribeModelfiles,
} from "./modelfiles"

/**
 * What a Modelfile is doing now:
 * - `active`: requests for its name are served;
 * - `invalid`: it doesn't parse;
 * - `conflict`: another file claims its name, or its name is a real model id;
 * - `unavailable`: its `FROM` can't serve it now.
 */
export type ModelfileState = "active" | "invalid" | "conflict" | "unavailable"

export interface ModelfileStatus {
  file: string
  name: string
  state: ModelfileState
  /** Why it isn't active, in plain words. */
  reason?: string
  /** Its `FROM`, when it parses. */
  from?: string
  /** For an active file: settings switched off for its model, and why. */
  warnings?: Array<string>
  /** Its `on_unsupported`, when it parses. */
  policy?: "drop" | "warn" | "error"
}

/** The catalog hasn't loaded: every `FROM` would look missing, so this
 *  isn't reported as a problem. */
const CATALOG_PENDING = "the model catalog hasn't loaded yet"

function statusOf(
  entry: ModelfileFile,
  set: ModelfileSet,
  models: ReadonlyArray<Model>,
): ModelfileStatus {
  const { file, name, result } = entry
  const from =
    result.ok ?
      {
        from: result.modelfile.from,
        policy: result.modelfile.onUnsupported ?? ("warn" as const),
      }
    : {}
  const clashes = set.clashes.get(file)
  if (clashes) {
    const described = clashes.map((clash) => {
      const others = clash.files
        .filter((other) => other !== file)
        .map((other) => path.basename(other))
      return `"${clash.name}" is also claimed by ${others.join(" and ")}`
    })
    return {
      file,
      name,
      state: "conflict",
      reason: `${described.join("; ")}; none of them is used until only one claims it`,
      ...from,
    }
  }
  if (!result.ok) {
    const where = result.line === null ? "" : `line ${result.line}: `
    return { file, name, state: "invalid", reason: `${where}${result.message}` }
  }
  if (models.some((model) => model.id === reverseId(name))) {
    return {
      file,
      name,
      state: "conflict",
      reason: `"${name}" is the id of a real model, which a file name can't replace; rename the file and use ALIAS to stand in for it`,
      ...from,
    }
  }
  if (models.length === 0) {
    return {
      file,
      name,
      state: "unavailable",
      reason: CATALOG_PENDING,
      ...from,
    }
  }
  const resolution = resolveModelMapping({
    requestedModel: reverseId(name),
    rules: [],
    models,
    endpoint: null,
    modelfiles: set,
  })
  if (resolution.status === "resolved") {
    const warnings = modelfileWarnings(result.modelfile, resolution.model)
    return {
      file,
      name,
      state: "active",
      ...from,
      ...(warnings.length > 0 ? { warnings } : {}),
    }
  }
  if (resolution.status !== "invalid-target") {
    return { file, name, state: "active", ...from }
  }
  return {
    file,
    name,
    state: "unavailable",
    reason:
      modelfileUnusableReason(
        result.modelfile,
        resolution.reason,
        resolution.context,
      ) ?? `FROM "${result.modelfile.from}" can't be used`,
    ...from,
  }
}

/** The status of every file in `set` against the catalog `models`. */
export function modelfileStatuses(
  set: ModelfileSet,
  models: ReadonlyArray<Model>,
): Array<ModelfileStatus> {
  return set.files.map((entry) => statusOf(entry, set, models))
}

function describe(status: ModelfileStatus): string {
  return `${status.state}: ${status.reason ?? ""} ${(status.warnings ?? []).join("; ")}`
}

/** What was last reported per file, so only changes are logged. */
const reported = new Map<string, string>()

/**
 * Logs each file whose status changed since the last report: a warning when
 * it becomes unusable (or unusable for a new reason), also told to the person
 * as a `modelfile-problem` notice, and a note when it is usable again. A file
 * seen for the first time as active isn't logged.
 */
export function reportModelfileStatuses(
  statuses: ReadonlyArray<ModelfileStatus>,
): void {
  const present = new Set<string>()
  for (const status of statuses) {
    present.add(status.file)
    if (status.reason === CATALOG_PENDING) continue
    const key = describe(status)
    const previous = reported.get(status.file)
    if (previous === key) continue
    reported.set(status.file, key)
    if (status.state === "active") {
      if (previous !== undefined && !previous.startsWith("active")) {
        consola.info(`Modelfile ${status.file} is usable again.`)
      }
      if (status.warnings && status.policy !== "drop") {
        consola.warn(
          `Modelfile ${status.file} has settings off: ${status.warnings.join("; ")}.`,
        )
      }
      continue
    }
    consola.warn(`Modelfile ${status.file}: ${status.reason}.`)
    notifyUser({
      code: "modelfile-problem",
      params: { name: status.name },
      message: `The Modelfile "${status.name}" isn't being used: ${status.reason}.`,
      // `reported` already notes each file's problem once until it changes.
      cooldownMs: 0,
      alreadyLogged: true,
    })
  }
  for (const file of reported.keys()) {
    if (!present.has(file)) reported.delete(file)
  }
}

let memo:
  | {
      set: ModelfileSet
      models: ReadonlyArray<Model>
      lookups: number
      refusals: number
      statuses: Array<ModelfileStatus>
    }
  | undefined
let unsubscribeCatalog: (() => void) | undefined
let unsubscribeFiles: (() => void) | undefined

/**
 * The current status of every Modelfile, worked out again when the folder,
 * the catalog or a learned context window changes, and logged on change.
 * Also re-checks whenever Copilot's catalog is replaced.
 */
export function currentModelfileStatuses(): ReadonlyArray<ModelfileStatus> {
  unsubscribeCatalog ??= subscribeModelCatalogChanged(() => {
    currentModelfileStatuses()
  })
  unsubscribeFiles ??= subscribeModelfiles(() => {
    currentModelfileStatuses()
  })
  const set = modelfiles()
  const models = state.models?.data ?? []
  const lookups = contextLookupVersion()
  const refusals = refusalsVersion()
  if (
    memo?.set !== set
    || memo.models !== models
    || memo.lookups !== lookups
    || memo.refusals !== refusals
  ) {
    memo = {
      set,
      models,
      lookups,
      refusals,
      statuses: modelfileStatuses(set, models),
    }
    reportModelfileStatuses(memo.statuses)
  }
  return memo.statuses
}

/** Test seam: forget what was reported and stop watching the catalog. */
export function __resetModelfileStatusesForTests(): void {
  reported.clear()
  memo = undefined
  unsubscribeCatalog?.()
  unsubscribeCatalog = undefined
  unsubscribeFiles?.()
  unsubscribeFiles = undefined
}
