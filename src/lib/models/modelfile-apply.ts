/**
 * Applies a Modelfile's settings to a request on a Copilot model.
 *
 * Each setting is, for the model serving the request, exactly one of:
 * - unset: the Modelfile doesn't set it; the request is left alone;
 * - applied: the Modelfile's value replaces the client's;
 * - switched off: the Modelfile sets it but this model can't take it; the
 *   field is removed from the request whichever side sent it, and the
 *   file's status says so.
 * Requests that don't go through a Modelfile are never changed here.
 */

import consola from "consola"

import type { AnthropicMessagesPayload } from "~/lib/models/anthropic-types"
import type { ChatCompletionsPayload } from "~/services/copilot/create-chat-completions"
import type { ResponsesPayload } from "~/services/copilot/create-responses"
import type { Model } from "~/services/copilot/get-models"

import { requestContext } from "~/lib/http/request-context"
import { subscribeModelCatalogChanged } from "~/lib/runtime-state/state"

import type { Modelfile, ModelfileOptions } from "./modelfile-parse"

import { RESPONSES_MIN_OUTPUT_TOKENS } from "./responses-limits"

/** The sampling settings a request field carries. */
export type SamplingSetting =
  | "temperature"
  | "top_p"
  | "top_k"
  | "seed"
  | "stop"

const SAMPLING: ReadonlyArray<SamplingSetting> = [
  "temperature",
  "top_p",
  "top_k",
  "seed",
  "stop",
]

/** Settings no Copilot model has a field for. */
const NOT_ON_COPILOT = [
  "min_p",
  "repeat_penalty",
  "repeat_last_n",
  "draft_num_predict",
] as const satisfies ReadonlyArray<keyof ModelfileOptions>

/** How a request reaches the upstream: the inbound wire, or the wire the
 *  Messages route translates to. */
export type ModelfileWire =
  | "messages"
  | "messages-via-responses"
  | "messages-via-chat"
  | "responses"
  | "chat"

/** The sampling settings each wire carries upstream. */
const WIRE_TAKES: Readonly<
  Record<ModelfileWire, ReadonlySet<SamplingSetting>>
> = {
  messages: new Set(["temperature", "top_p", "top_k", "stop"]),
  // The Responses translation fixes temperature at 1 and drops the rest.
  "messages-via-responses": new Set(["top_p"]),
  "messages-via-chat": new Set(["temperature", "top_p", "stop"]),
  responses: new Set(["temperature", "top_p"]),
  chat: new Set(["temperature", "top_p", "stop", "seed"]),
}

/** The wire a `/v1/messages` request travels on, from the transport the
 *  handler chose for it. */
export function messagesWire(
  transport: "messages" | "responses" | "chat",
): ModelfileWire {
  if (transport === "messages") return "messages"
  return transport === "responses" ?
      "messages-via-responses"
    : "messages-via-chat"
}

/** The wire a `route` request for `model` usually travels on (the status
 *  uses it; a request uses the transport the handler actually chose). */
export function wireFor(
  route: "messages" | "responses" | "chat",
  model: Model,
): ModelfileWire {
  if (route !== "messages") return route
  const endpoints = model.supported_endpoints ?? []
  if (endpoints.includes("/v1/messages")) return "messages"
  if (endpoints.includes("/responses")) return "messages-via-responses"
  return "messages-via-chat"
}

/** Learned refusals: the sampling settings each model rejected. */
const refused = new Map<string, Set<SamplingSetting>>()
let refusedVersion = 0
let unsubscribe: (() => void) | undefined

/** Changes whenever a refusal is learned or forgotten, so statuses built
 *  from the old ones are worked out again. */
export function refusalsVersion(): number {
  return refusedVersion
}

/** Remembers that `modelId` rejected these settings, until Copilot's model
 *  list is replaced or Maximal restarts. */
export function recordRefusedSettings(
  modelId: string,
  settings: Iterable<SamplingSetting>,
): void {
  unsubscribe ??= subscribeModelCatalogChanged(() => {
    refused.clear()
    refusedVersion += 1
  })
  const known = refused.get(modelId) ?? new Set()
  for (const setting of settings) known.add(setting)
  refused.set(modelId, known)
  refusedVersion += 1
}

export function refusedSettings(modelId: string): ReadonlySet<SamplingSetting> {
  return refused.get(modelId) ?? new Set()
}

/** Test seam: forget learned refusals. */
export function __resetRefusedSettingsForTests(): void {
  refused.clear()
  unsubscribe?.()
  unsubscribe = undefined
}

/** The sampling settings the Modelfile sets. */
function setSampling(
  options: ModelfileOptions | undefined,
): Array<SamplingSetting> {
  if (!options) return []
  return SAMPLING.filter((setting) => options[setting] !== undefined)
}

/**
 * Why each sampling setting the Modelfile sets is switched off for `model`
 * on `wire`, by setting; settings not listed are applied.
 */
export function switchedOffSampling(
  modelfile: Modelfile,
  model: Model,
  wire: ModelfileWire,
): Map<SamplingSetting, string> {
  const off = new Map<SamplingSetting, string>()
  const takes = WIRE_TAKES[wire]
  const learned = refusedSettings(model.id)
  const adaptive =
    wire === "messages" && model.capabilities.supports.adaptive_thinking
  const set = setSampling(modelfile.options)
  for (const setting of set) {
    if (learned.has(setting)) {
      off.set(setting, `${model.id} refused it`)
    } else if (!takes.has(setting)) {
      off.set(setting, "this route has no such field for the model")
    } else if (adaptive && setting !== "stop") {
      off.set(setting, `${model.id} takes no sampling settings`)
    }
  }
  // Copilot rejects temperature and top_p together on Claude models.
  if (
    wire === "messages"
    && set.includes("temperature")
    && set.includes("top_p")
    && !off.has("temperature")
    && !off.has("top_p")
  ) {
    off.set("top_p", `${model.id} takes temperature or top_p, not both`)
  }
  return off
}

/** `num_predict`, clamped to the model's output limit. */
function outputLimit(modelfile: Modelfile, model: Model): number | undefined {
  const wanted = modelfile.options?.num_predict
  if (wanted === undefined) return undefined
  const limit = model.capabilities.limits.max_output_tokens
  return limit === undefined ? wanted : Math.min(wanted, limit)
}

/** The Modelfile's system text: `SYSTEM`, then any `MESSAGE system` turns. */
function systemText(modelfile: Modelfile): string | undefined {
  const parts = [
    modelfile.system,
    ...(modelfile.messages ?? [])
      .filter((message) => message.role === "system")
      .map((message) => message.content),
  ].filter((part): part is string => part !== undefined && part !== "")
  return parts.length > 0 ? parts.join("\n\n") : undefined
}

/** The Modelfile's example turns, in file order. */
function exampleTurns(
  modelfile: Modelfile,
): Array<{ role: "user" | "assistant"; content: string }> {
  return (modelfile.messages ?? []).flatMap((message) =>
    message.role === "system" ?
      []
    : [{ role: message.role, content: message.content }],
  )
}

function prependText(first: string, rest: string | null | undefined): string {
  return rest ? `${first}\n\n${rest}` : first
}

type SamplingFields = Partial<
  Record<"temperature" | "top_p" | "top_k" | "seed", number | null>
>

const NUMERIC_SAMPLING = ["temperature", "top_p", "top_k", "seed"] as const

/**
 * Writes the applied sampling settings and clears the switched-off ones
 * (an `undefined` field isn't sent). A field the wire lacks is always off.
 */
function applySampling(
  payload: SamplingFields,
  options: ModelfileOptions,
  off: ReadonlyMap<SamplingSetting, string>,
): void {
  for (const field of NUMERIC_SAMPLING) {
    if (off.has(field)) {
      payload[field] = undefined
    } else if (options[field] !== undefined) {
      payload[field] = options[field]
    }
  }
}

/**
 * What applying `modelfile` to a request for `model` on `wire` changes from
 * what the file asks: each setting switched off, and a clamped
 * `num_predict`, in words for a header, a log or a 400.
 */
export function modelfileAdjustments(
  modelfile: Modelfile,
  model: Model,
  wire: ModelfileWire,
): Array<string> {
  const unused = [
    ...(modelfile.template === undefined ? [] : ["TEMPLATE"]),
    ...(modelfile.adapter === undefined ? [] : ["ADAPTER"]),
    ...NOT_ON_COPILOT.filter((name) => modelfile.options?.[name] !== undefined),
  ]
  const adjustments = unused.map(
    (name) => `${name} is off (Copilot models don't take it)`,
  )
  for (const [setting, why] of switchedOffSampling(modelfile, model, wire)) {
    adjustments.push(`${setting} is off (${why})`)
  }
  const wanted = modelfile.options?.num_predict
  const limit = model.capabilities.limits.max_output_tokens
  if (wanted !== undefined && limit !== undefined && wanted > limit) {
    adjustments.push(
      `num_predict ${wanted} is cut to ${model.id}'s ${limit}-token output limit`,
    )
  }
  const sent =
    wanted === undefined || limit === undefined ?
      wanted
    : Math.min(wanted, limit)
  if (
    wire === "messages-via-responses"
    && sent !== undefined
    && sent < RESPONSES_MIN_OUTPUT_TOKENS
  ) {
    adjustments.push(
      `num_predict ${sent} is raised to ${RESPONSES_MIN_OUTPUT_TOKENS} (the least sent through the Responses API)`,
    )
  }
  return adjustments
}

/** What a request is being served with. */
export interface ModelfileTarget {
  modelfile: Modelfile
  model: Model
  wire: ModelfileWire
}

/**
 * Starts applying a Modelfile to the current request: records its
 * `on_unsupported` policy and the sampling settings it applies (the only
 * ones a refusal retry may drop), and returns the client's 400 message when
 * the policy is `error` and a setting can't be applied as written. With
 * `warn`, what changes goes in the response's warning header.
 */
function startModelfileRequest(
  { modelfile, model, wire }: ModelfileTarget,
  extra: ReadonlyArray<string> = [],
): string | undefined {
  const policy = modelfile.onUnsupported ?? "warn"
  const off = switchedOffSampling(modelfile, model, wire)
  const applied = setSampling(modelfile.options).filter(
    (setting) => !off.has(setting),
  )
  const context = { policy, notes: [] as Array<string>, applied }
  const store = requestContext.getStore()
  if (store) store.modelfile = context
  const adjustments = [
    ...modelfileAdjustments(modelfile, model, wire),
    ...extra,
  ]
  if (adjustments.length === 0) return undefined
  const named = `Modelfile "${modelfile.name}" (${modelfile.file.split(/[\\/]/).pop() ?? modelfile.file})`
  if (policy === "error") {
    return `${named} can't be applied as written to ${model.id} on ${ROUTE_OF[wire]}: ${adjustments.join("; ")}. Remove those settings, or set PARAMETER on_unsupported to warn or drop.`
  }
  if (policy === "warn") context.notes.push(...adjustments)
  return undefined
}

/** Puts the Modelfile's `SYSTEM` and example turns into a `/v1/messages`
 *  payload (also used to count its tokens). */
export function applyModelfilePrompt(
  payload: AnthropicMessagesPayload,
  modelfile: Modelfile,
): void {
  const system = systemText(modelfile)
  if (system !== undefined) {
    payload.system =
      Array.isArray(payload.system) ?
        [{ type: "text", text: system }, ...payload.system]
      : prependText(system, payload.system)
  }
  const turns = exampleTurns(modelfile)
  if (turns.length > 0) payload.messages = [...turns, ...payload.messages]
}

/** A thinking budget that fits under `limit`: Anthropic needs it below
 *  `max_tokens` and at least 1024. Undefined when nothing has to change. */
function fittedThinkingBudget(
  payload: AnthropicMessagesPayload,
  limit: number | undefined,
): number | undefined {
  const thinking = payload.thinking as
    | { type?: string; budget_tokens?: number }
    | undefined
  const budget = thinking?.budget_tokens
  if (thinking?.type !== "enabled" || budget === undefined) return undefined
  if (limit === undefined || budget < limit) return undefined
  return Math.max(1024, limit - 1)
}

/**
 * Applies a Modelfile to a `/v1/messages` request travelling on `wire` (from
 * the transport the handler chose). The file's choice between
 * `temperature` and `top_p` wins over the client's on Claude, which takes
 * only one; a client's thinking budget is lowered to fit `num_predict`.
 */
export function applyModelfileToMessages(
  payload: AnthropicMessagesPayload,
  target: ModelfileTarget,
): string | undefined {
  const { modelfile, model, wire } = target
  const limit = outputLimit(modelfile, model)
  const budget =
    wire === "messages" ? fittedThinkingBudget(payload, limit) : undefined
  const extra =
    budget === undefined ?
      []
    : [`the thinking budget is lowered to ${budget} to fit num_predict`]
  const refusal = startModelfileRequest(target, extra)
  if (refusal) return refusal
  applyModelfilePrompt(payload, modelfile)
  if (limit !== undefined) {
    payload.max_tokens =
      budget !== undefined && budget >= limit ? budget + 1 : limit
  }
  if (budget !== undefined && payload.thinking) {
    payload.thinking = { ...payload.thinking, budget_tokens: budget }
  }
  const options = modelfile.options ?? {}
  const off = switchedOffSampling(modelfile, model, wire)
  applySampling(payload, options, off)
  if (
    wire === "messages"
    && options.top_p !== undefined
    && !off.has("top_p")
    && options.temperature === undefined
  ) {
    // Claude takes temperature or top_p, not both; the file chose top_p.
    payload.temperature = undefined
  }
  if (off.has("stop")) delete payload.stop_sequences
  else if (options.stop) payload.stop_sequences = options.stop
  return undefined
}

/** Applies `modelfile` to a `/responses` request served by `model`. */
export function applyModelfileToResponses(
  payload: ResponsesPayload,
  modelfile: Modelfile,
  model: Model,
): string | undefined {
  const refusal = startModelfileRequest({ modelfile, model, wire: "responses" })
  if (refusal) return refusal
  const system = systemText(modelfile)
  if (system !== undefined) {
    payload.instructions = prependText(system, payload.instructions)
  }
  const turns = exampleTurns(modelfile)
  if (turns.length > 0) {
    const input =
      typeof payload.input === "string" ?
        [{ role: "user" as const, content: payload.input }]
      : (payload.input ?? [])
    payload.input = [...turns, ...input]
  }
  const limit = outputLimit(modelfile, model)
  if (limit !== undefined) payload.max_output_tokens = limit
  const off = switchedOffSampling(modelfile, model, "responses")
  applySampling(payload, modelfile.options ?? {}, off)
  if (off.has("stop")) delete (payload as { stop?: unknown }).stop
  return undefined
}

/** Applies `modelfile` to a `/chat/completions` request served by `model`. */
export function applyModelfileToChat(
  payload: ChatCompletionsPayload,
  modelfile: Modelfile,
  model: Model,
): string | undefined {
  const refusal = startModelfileRequest({ modelfile, model, wire: "chat" })
  if (refusal) return refusal
  const system = systemText(modelfile)
  const turns = exampleTurns(modelfile)
  if (system !== undefined || turns.length > 0) {
    const leading = payload.messages.findIndex(
      (message) => message.role !== "system" && message.role !== "developer",
    )
    const split = leading === -1 ? payload.messages.length : leading
    payload.messages = [
      ...(system === undefined ?
        []
      : [{ role: "system" as const, content: system }]),
      ...payload.messages.slice(0, split),
      ...turns,
      ...payload.messages.slice(split),
    ]
  }
  const limit = outputLimit(modelfile, model)
  if (limit !== undefined) payload.max_tokens = limit
  const options = modelfile.options ?? {}
  const off = switchedOffSampling(modelfile, model, "chat")
  applySampling(payload, options, off)
  if (off.has("stop")) delete payload.stop
  else if (options.stop) payload.stop = options.stop
  return undefined
}

const ROUTE_OF: Readonly<Record<ModelfileWire, string>> = {
  messages: "/v1/messages",
  "messages-via-responses": "/v1/messages",
  "messages-via-chat": "/v1/messages",
  responses: "/responses",
  chat: "/chat/completions",
}

/** The wires `model` is reached on, one per route it serves. */
function wiresOf(model: Model): Array<ModelfileWire> {
  const endpoints = model.supported_endpoints ?? []
  const wires: Array<ModelfileWire> = [wireFor("messages", model)]
  if (endpoints.includes("/responses")) wires.push("responses")
  if (endpoints.includes("/chat/completions")) wires.push("chat")
  return wires
}

/**
 * What an active Modelfile serving `model` can't apply as written, for its
 * status: each adjustment with the routes it happens on.
 */
export function modelfileWarnings(
  modelfile: Modelfile,
  model: Model,
): Array<string> {
  const routes = new Map<string, Array<string>>()
  for (const wire of wiresOf(model)) {
    for (const adjustment of modelfileAdjustments(modelfile, model, wire)) {
      const list = routes.get(adjustment) ?? []
      if (!list.includes(ROUTE_OF[wire])) list.push(ROUTE_OF[wire])
      routes.set(adjustment, list)
    }
  }
  const warnings = [...routes].map(
    ([adjustment, on]) => `${adjustment} on ${on.join(", ")}`,
  )
  if (modelfile.requires !== undefined) {
    warnings.push("REQUIRES is ignored for a Copilot model")
  }
  return warnings
}

/** The request fields that carry each sampling setting. */
const FIELDS: Readonly<Record<string, SamplingSetting>> = {
  temperature: "temperature",
  top_p: "top_p",
  top_k: "top_k",
  seed: "seed",
  stop: "stop",
  stop_sequences: "stop",
}

function mentions(text: string, field: string): boolean {
  return new RegExp(`(?<![a-z_])${field}(?![a-z_])`, "i").test(text)
}

/** Wording that says a field isn't taken at all, rather than that its value
 *  is wrong ("temperature: range: 0..1"). Only such an error is learned. */
const REFUSAL =
  /not supported|unsupported|not allowed|unrecognized|unknown (?:parameter|field)|extra inputs/i

/**
 * For a request a Modelfile serves: when the upstream answers 400 naming
 * sampling settings the file applied, retry once without them (an error
 * that names none isn't retried). When the retry succeeds and the error
 * said the settings aren't taken at all (not that a value is out of range),
 * the model is remembered to refuse them, so they are switched off from then
 * on and the file's status says so. When it fails, the first answer is kept.
 */
export async function retryWithoutRefusedSampling(
  response: Response,
  payload: object,
  resend: (body: Record<string, unknown>) => Promise<Response>,
): Promise<Response> {
  if (response.ok || response.status !== 400) return response
  const context = requestContext.getStore()?.modelfile
  // A file set to error gets the model's refusal as it is.
  if (!context || context.policy === "error") return response
  const body = payload as Record<string, unknown>
  // Only settings the file applied: a field the client sent alone is the
  // client's, and is left as it was.
  const present = Object.entries(FIELDS)
    .filter(
      ([field, setting]) =>
        context.applied.includes(setting)
        && body[field] !== undefined
        && body[field] !== null,
    )
    .map(([field]) => field)
  if (present.length === 0) return response
  const text = await response.clone().text()
  const dropped = present.filter((field) => mentions(text, field))
  if (dropped.length === 0) return response
  const retry = Object.fromEntries(
    Object.entries(body).filter(([key]) => !dropped.includes(key)),
  )
  const second = await resend(retry)
  if (!second.ok) return response
  const model = typeof body.model === "string" ? body.model : ""
  const them = dropped.length > 1 ? "them" : "it"
  let note = `${model} rejected ${dropped.join(", ")} as sent; sent without ${them}`
  if (REFUSAL.test(text)) {
    recordRefusedSettings(
      model,
      dropped.map((field) => FIELDS[field] ?? "temperature"),
    )
    note = `${model} refused ${dropped.join(", ")}; sent without ${them}, and switched off from now on`
  }
  if (context.policy === "warn") {
    context.notes.push(note)
    consola.warn(`${note}.`)
  }
  return second
}
