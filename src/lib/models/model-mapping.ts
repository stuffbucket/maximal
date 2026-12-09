import path from "node:path"

import type { ModelMappingRule } from "~/lib/config/config"
import type { Model } from "~/services/copilot/get-models"

import type { BlockedModelfileName, Modelfile } from "./modelfiles"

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
  /** No Modelfile answers to the name: files clash over it, or the one
   *  that claims it doesn't parse. */
  | "modelfile-blocked"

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
      blocked?: BlockedModelfileName | ShadowedModelfile
    }

/** A file switched off because its file name is a real model id; its
 *  aliases answer with this. */
export interface ShadowedModelfile {
  reason: "shadows"
  file: string
  fileName: string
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

/** Why no Modelfile answers to `name`, for the client's 400. */
function blockedErrorMessage(
  name: string,
  blocked: BlockedModelfileName | ShadowedModelfile,
): string {
  switch (blocked.reason) {
    case "clash": {
      const { clash } = blocked
      const files = clash.files.map((file) => path.basename(file))
      if (clash.name === name) {
        return `Modelfile name "${name}" is claimed by ${files.join(" and ")}, so none of them is used. Rename or remove all but one.`
      }
      return `Modelfile name "${name}" isn't used: "${clash.name}" is claimed by ${files.join(" and ")}, so none of them is used. Rename or remove all but one.`
    }
    case "shadows": {
      return `Modelfile "${name}" (${path.basename(blocked.file)}) isn't used: its file name "${blocked.fileName}" is the id of a real model. Rename the file, and use ALIAS to stand in for "${blocked.fileName}".`
    }
    default: {
      const { line, message } = blocked.failure
      const where = line === null ? "" : ` (line ${line})`
      return `Modelfile "${name}" (${path.basename(blocked.file)}) can't be used: ${message}${where}.`
    }
  }
}

/** The client's 400. A Modelfile is named by its file name only: the full
 *  path would show the user's home folder. */
export function modelMappingErrorBody(
  result: Extract<ModelMappingResult, { status: "invalid-target" }>,
): ModelMappingErrorBody {
  let message: string
  if (result.blocked) {
    // The blocked name: the requested one, or the tier target it maps to.
    message = blockedErrorMessage(result.resolvedModel, result.blocked)
  } else if (result.modelfile) {
    message = modelfileErrorMessage(result, result.modelfile)
  } else {
    message = `Model mapping for "${result.requestedModel}" targets unavailable model "${result.resolvedModel}".`
  }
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
  /** Modelfile aliases by name, with the names no file answers to. They are
   *  checked before `rules`. */
  modelfiles?: ModelfileLookup
}

/** The Modelfiles a resolution consults: usable files by name, and the
 *  names blocked because files clash over them or don't parse. */
export type ModelfileLookup = ReadonlyMap<string, Modelfile> & {
  readonly blocked?: ReadonlyMap<string, BlockedModelfileName>
}

/** Whether `id` is, or may be, a real model: any id may be while the
 *  catalog is empty (not loaded yet, or its fetch failed). */
function mayBeRealModel(id: string, models: ReadonlyArray<Model>): boolean {
  return models.length === 0 || models.some((candidate) => candidate.id === id)
}

/**
 * The Modelfile that answers `requestedModel`, if any. An `ALIAS` answers
 * even for a real model id; a file's own name never replaces a real model:
 * when the live catalog has that id, or is empty so it may, the file is
 * ignored (its status says so).
 */
function activeModelfile(
  requestedModel: string,
  models: ReadonlyArray<Model>,
  modelfiles: ModelfileLookup | undefined,
): Modelfile | undefined {
  const modelfile = modelfiles?.get(requestedModel)
  if (!modelfile) return undefined
  // Names are looked up in Copilot's form; a dash-date file name is its
  // dotted id.
  if (reverseId(modelfile.name) !== requestedModel) return modelfile
  return mayBeRealModel(requestedModel, models) ? undefined : modelfile
}

function blockedResult(
  requestedModel: string,
  blocked: BlockedModelfileName | ShadowedModelfile,
): ModelMappingResult {
  return {
    status: "invalid-target",
    reason: "modelfile-blocked",
    requestedModel,
    resolvedModel: requestedModel,
    blocked,
  }
}

/**
 * Why no Modelfile answers to `requestedModel` although one claims it, if
 * so: the files clash over a name, the one that claims it doesn't parse, or
 * it is an alias of a file named like a real model. A file's own name never
 * replaces a real model, so a blocked file name that is a real id isn't
 * reported; a blocked ALIAS is, even for a real id.
 */
function blockedModelfile(
  requestedModel: string,
  models: ReadonlyArray<Model>,
  modelfiles: ModelfileLookup | undefined,
): ModelMappingResult | undefined {
  const isReal = (id: string) => models.some((candidate) => candidate.id === id)
  const blocked = modelfiles?.blocked?.get(requestedModel)
  if (blocked && (blocked.byAlias || !mayBeRealModel(requestedModel, models))) {
    return blockedResult(requestedModel, blocked)
  }
  const found = modelfiles?.get(requestedModel)
  const fileName = found ? reverseId(found.name) : undefined
  if (found && fileName !== requestedModel && isReal(fileName ?? "")) {
    return blockedResult(requestedModel, {
      reason: "shadows",
      file: found.file,
      fileName: found.name,
    })
  }
  return undefined
}

/** Why a Modelfile can't be used on any route, in plain words, for its
 *  status. A `FROM` that lacks one route's endpoint still serves the others;
 *  undefined for that reason. */
export function modelfileUnusableReason(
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
  const blocked = blockedModelfile(requestedModel, models, modelfiles)
  if (blocked) return blocked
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
