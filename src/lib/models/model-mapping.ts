import consola from "consola"
import path from "node:path"

import type { ModelMappingRule } from "~/lib/config/config"
import type { Model } from "~/services/copilot/get-models"

import type { Modelfile } from "./modelfiles"

import { reverseId } from "./anthropic-id-rewrite"
import { chooseContextModel } from "./modelfile-context"

export type InvalidModelMappingReason =
  | "missing"
  | "not-chat"
  | "unsupported-endpoint"
  /** No model serving the Modelfile's `FROM` has the `num_ctx` it asks for. */
  | "context-too-small"
  /** The context window of the Modelfile's `FROM` can't be found. */
  | "context-unknown"

/** What a Modelfile's `num_ctx` asked for, when that is why it can't run. */
export interface ContextShortfall {
  wanted: number
  /** The largest window on offer, when every one is known. */
  largest?: number
  /** Ids whose window no source states. */
  unknownIds?: Array<string>
}

export interface ModelMappingErrorBody {
  error: {
    message: string
    type: "invalid_request_error"
  }
}

export type ModelMappingResult =
  | {
      status: "unmatched"
      requestedModel: string
      resolvedModel: string
    }
  | {
      status: "resolved"
      requestedModel: string
      resolvedModel: string
      model: Model
      modelfile?: Modelfile
    }
  | {
      status: "invalid-target"
      reason: InvalidModelMappingReason
      requestedModel: string
      resolvedModel: string
      modelfile?: Modelfile
      context?: ContextShortfall
    }

function globToRegExp(pattern: string): RegExp {
  let source = ""
  for (const character of pattern) {
    if (character === "*") source += ".*"
    else if (character === "?") source += "."
    else {
      source += character.replaceAll(/[\\^$.*+?()[\]{}|]/gu, String.raw`\$&`)
    }
  }
  return new RegExp(`^(?:${source})$`, "u")
}

function matches(modelId: string, rule: ModelMappingRule): boolean {
  switch (rule.match.type) {
    case "exact": {
      return modelId === rule.match.value
    }
    case "glob": {
      return globToRegExp(rule.match.value).test(modelId)
    }
    case "regex": {
      return new RegExp(`^(?:${rule.match.value})$`, rule.match.flags).test(
        modelId,
      )
    }
    default: {
      return false
    }
  }
}

function tokens(count: number): string {
  return count.toLocaleString("en-US")
}

/** `"a"`, `"a" or "b"`, `"a", "b" or "c"`. */
function quoted(ids: ReadonlyArray<string>): string {
  const names = ids.map((id) => `"${id}"`)
  const last = names.pop() ?? ""
  return names.length > 0 ? `${names.join(", ")} or ${last}` : last
}

/** Why a Modelfile can't run, for the client's 400. */
function modelfileErrorMessage(
  result: Extract<ModelMappingResult, { status: "invalid-target" }>,
  modelfile: Modelfile,
): string {
  const named = `Modelfile "${modelfile.name}" (${path.basename(modelfile.file)})`
  const { context, resolvedModel } = result
  if (context && result.reason === "context-too-small") {
    return `${named} asks for a ${tokens(context.wanted)}-token context window, but "${resolvedModel}" has at most ${tokens(context.largest ?? 0)} tokens.`
  }
  if (context && result.reason === "context-unknown") {
    return `${named} asks for a ${tokens(context.wanted)}-token context window, but neither Copilot nor the model's provider says how large the context window of ${quoted(context.unknownIds ?? [resolvedModel])} is.`
  }
  return `${named} targets unavailable model "${resolvedModel}".`
}

/** The client's 400. A Modelfile is named by its file name only: the full
 *  path would show the user's home folder. */
export function modelMappingErrorBody(
  result: Extract<ModelMappingResult, { status: "invalid-target" }>,
): ModelMappingErrorBody {
  const message =
    result.modelfile ?
      modelfileErrorMessage(result, result.modelfile)
    : `Model mapping for "${result.requestedModel}" targets unavailable model "${result.resolvedModel}".`
  return {
    error: {
      message,
      type: "invalid_request_error",
    },
  }
}

export interface ResolveModelMappingOptions {
  requestedModel: string
  rules: ReadonlyArray<ModelMappingRule>
  models: ReadonlyArray<Model>
  endpoint: string | null
  /** Modelfile aliases by name. They are checked before `rules`. */
  modelfiles?: ReadonlyMap<string, Modelfile>
}

const warnedShadowedModelfiles = new Set<string>()

/**
 * The Modelfile that answers `requestedModel`, if any. A Modelfile never
 * shadows a real model: when the live catalog has that id, the Modelfile is
 * ignored, with one warning per name for the life of the process.
 */
function activeModelfile(
  requestedModel: string,
  models: ReadonlyArray<Model>,
  modelfiles: ReadonlyMap<string, Modelfile> | undefined,
): Modelfile | undefined {
  const modelfile = modelfiles?.get(requestedModel)
  if (!modelfile) return undefined
  if (!models.some((candidate) => candidate.id === requestedModel)) {
    return modelfile
  }
  if (!warnedShadowedModelfiles.has(requestedModel)) {
    warnedShadowedModelfiles.add(requestedModel)
    consola.warn(
      `Modelfile ${modelfile.file} is ignored because a real model has the id "${requestedModel}".`,
    )
  }
  return undefined
}

/** Why a Modelfile can't be used on any route, in plain words, for the log.
 *  A `FROM` that lacks one route's endpoint still serves the others. */
function unusableReason(
  modelfile: Modelfile,
  reason: InvalidModelMappingReason,
  context: ContextShortfall | undefined,
): string | undefined {
  const from = `FROM "${modelfile.from}"`
  switch (reason) {
    case "missing": {
      return `${from} isn't in the model catalog`
    }
    case "not-chat": {
      return `${from} isn't a chat model`
    }
    case "context-too-small": {
      return `num_ctx ${context?.wanted} is larger than the ${context?.largest}-token context window ${from} has`
    }
    case "context-unknown": {
      return `num_ctx ${context?.wanted} can't be checked: neither Copilot nor the model's provider says how large the context window of ${quoted(context?.unknownIds ?? [modelfile.from])} is`
    }
    default: {
      return undefined
    }
  }
}

/** The reasons already warned about, per parsed Modelfile. The registry
 *  reparses a file only when its mtime changes, so each object is one version
 *  of one file. */
const warnedUnusableModelfiles = new WeakMap<
  Modelfile,
  Set<InvalidModelMappingReason>
>()

/**
 * Warns that `modelfile` can't be used, once per version of the file and
 * reason, however many lists and requests look it up. Nothing is said before
 * the catalog has loaded, when every `FROM` would look missing.
 */
function warnUnusableModelfile({
  modelfile,
  reason,
  models,
  context,
}: {
  modelfile: Modelfile
  reason: InvalidModelMappingReason
  models: ReadonlyArray<Model>
  context?: ContextShortfall
}): void {
  const why = unusableReason(modelfile, reason, context)
  if (!why || models.length === 0) return
  const warned = warnedUnusableModelfiles.get(modelfile) ?? new Set()
  if (warned.has(reason)) return
  warned.add(reason)
  warnedUnusableModelfiles.set(modelfile, warned)
  consola.warn(`Modelfile ${modelfile.file}: ${why}.`)
}

/**
 * The model that serves a Modelfile's `num_ctx`: `model` itself, a
 * long-context variant of it, or the reason neither will do.
 */
function servingModel({
  model,
  modelfile,
  models,
  endpoint,
}: {
  model: Model
  modelfile: Modelfile | undefined
  models: ReadonlyArray<Model>
  endpoint: string | null
}):
  | { model: Model }
  | {
      reason: "context-too-small" | "context-unknown"
      context: ContextShortfall
    } {
  const wanted = modelfile?.contextWindow
  if (wanted === undefined) return { model }
  const choice = chooseContextModel(model, wanted, { models, endpoint })
  switch (choice.status) {
    case "ok": {
      return { model: choice.model }
    }
    case "too-small": {
      return {
        reason: "context-too-small",
        context: { wanted, largest: choice.largest },
      }
    }
    default: {
      return {
        reason: "context-unknown",
        context: { wanted, unknownIds: choice.unknownIds },
      }
    }
  }
}

export function resolveModelMapping({
  requestedModel,
  rules,
  models,
  endpoint,
  modelfiles,
}: ResolveModelMappingOptions): ModelMappingResult {
  const modelfile = activeModelfile(requestedModel, models, modelfiles)
  // A Modelfile takes the same path as an exact rule on its name, so it gets
  // the same target checks. Its `FROM` may be in the dash-date form the
  // Anthropic model list shows.
  const rule =
    modelfile ?
      {
        match: { type: "exact", value: requestedModel },
        target: reverseId(modelfile.from),
      }
    : rules.find((candidate) => matches(requestedModel, candidate))
  if (!rule) {
    return {
      status: "unmatched",
      requestedModel,
      resolvedModel: requestedModel,
    }
  }
  const attached = modelfile ? { modelfile } : {}

  const model = models.find((candidate) => candidate.id === rule.target)
  if (!model) {
    if (modelfile) {
      warnUnusableModelfile({ modelfile, reason: "missing", models })
    }
    return {
      status: "invalid-target",
      reason: "missing",
      requestedModel,
      resolvedModel: rule.target,
      ...attached,
    }
  }
  // Picker visibility doesn't matter: the catalog only holds hidden chat
  // models that serve a routable endpoint. Embeddings, image and decisions
  // models are in the catalog too, but can't serve an inference route, and
  // `/v1/messages` passes no endpoint to check them against. An entry with no
  // declared type is treated as chat, as it was before.
  const type = (model as { capabilities?: { type?: string } }).capabilities
    ?.type
  if (type && type !== "chat") {
    if (modelfile) {
      warnUnusableModelfile({ modelfile, reason: "not-chat", models })
    }
    return {
      status: "invalid-target",
      reason: "not-chat",
      requestedModel,
      resolvedModel: rule.target,
      ...attached,
    }
  }
  const serving = servingModel({ model, modelfile, models, endpoint })
  if ("reason" in serving) {
    if (modelfile) {
      warnUnusableModelfile({
        modelfile,
        reason: serving.reason,
        models,
        context: serving.context,
      })
    }
    return {
      status: "invalid-target",
      reason: serving.reason,
      requestedModel,
      resolvedModel: rule.target,
      ...attached,
      context: serving.context,
    }
  }
  const served = serving.model
  if (endpoint && !served.supported_endpoints?.includes(endpoint)) {
    return {
      status: "invalid-target",
      reason: "unsupported-endpoint",
      requestedModel,
      resolvedModel: served.id,
      ...attached,
    }
  }

  return {
    status: "resolved",
    requestedModel,
    resolvedModel: served.id,
    model: served,
    ...attached,
  }
}
