/**
 * Wire DTOs for the model-listing endpoints (`/models`, `/v1/models`).
 *
 * maximal serves one catalog to clients speaking different protocols, so the
 * response SHAPE must match the client's protocol — not leak the raw Copilot
 * model (which carries `billing`, `policy`, capability internals, etc.).
 *
 * Two explicit mappers convert a Copilot `Model` to a protocol wire shape:
 *   - `toOpenAiModel` / `openAiModelList` — the historical documented default
 *     (OpenAI `object:"list"` envelope). Used for OpenAI-style clients (Codex,
 *     the openai SDK, LiteLLM) and as the fallback when no protocol is signalled.
 *   - `toAnthropicModel` / `anthropicModelList` — the Anthropic Models API shape
 *     (`{data, first_id, has_more, last_id}`, entries with `type:"model"`,
 *     `display_name`, `created_at`, `max_input_tokens`, `max_tokens`, and a
 *     structured `capabilities` object). Used for Anthropic clients (Claude
 *     Desktop, the anthropic SDK), detected via the `anthropic-version` header
 *     or an anthropic/claude user-agent. Lists only the models `/v1/messages`
 *     can serve; the OpenAI list keeps every model.
 *
 * Neither mapper spreads the source model, so no Copilot-internal field can
 * reach a client. A row a Modelfile serves also carries `modelfile`, built
 * field by field from the file the same way.
 */

import type { Modelfile } from "~/lib/models/modelfiles"
import type { Model } from "~/services/copilot/get-models"

import { forwardId } from "~/lib/models/anthropic-id-rewrite"
import { ROUTABLE_ENDPOINTS } from "~/lib/models/claude-auto-models"

const EPOCH_ISO = new Date(0).toISOString()

/** A catalog row to list, and the Modelfile that serves it, if one does. */
export interface ListedModel {
  model: Model
  modelfile?: Modelfile
}

/** The `modelfile` field of a row a Modelfile serves. */
export interface ModelfileMark {
  /** The file's own name. */
  name: string
  from: string
  aliases: Array<string>
}

function toModelfileMark(modelfile: Modelfile): ModelfileMark {
  return {
    name: modelfile.name,
    from: modelfile.from,
    aliases: [...(modelfile.aliases ?? [])],
  }
}

/** The field to add to a row: `modelfile` for a Modelfile's row, else none. */
function modelfileField(
  listed: ListedModel,
): { modelfile: ModelfileMark } | Record<never, never> {
  return listed.modelfile ?
      { modelfile: toModelfileMark(listed.modelfile) }
    : {}
}

// ── OpenAI shape ───────────────────────────────────────────────────────────

export interface OpenAiModel {
  id: string
  object: "model"
  created: number
  owned_by: string
  display_name: string
  description?: string
  max_input_tokens: number
  max_tokens: number
  modelfile?: ModelfileMark
}

export interface OpenAiModelList {
  object: "list"
  data: Array<OpenAiModel>
  has_more: false
}

interface DiscoveryMetadata {
  display_name: string
  description?: string
  max_input_tokens: number
  max_tokens: number
}

function toDiscoveryMetadata(model: Model): DiscoveryMetadata {
  const { limits } = model.capabilities
  return {
    display_name: model.name,
    ...(model.description ? { description: model.description } : {}),
    max_input_tokens:
      limits.max_context_window_tokens ?? limits.max_prompt_tokens ?? 0,
    max_tokens: limits.max_output_tokens ?? 0,
  }
}

export function toOpenAiModel(listed: ListedModel): OpenAiModel {
  const { model } = listed
  return {
    id: forwardId(model.id),
    object: "model",
    created: 0,
    owned_by: model.vendor,
    ...toDiscoveryMetadata(model),
    ...modelfileField(listed),
  }
}

export function openAiModelList(models: Array<ListedModel>): OpenAiModelList {
  return {
    object: "list",
    data: models.map((listed) => toOpenAiModel(listed)),
    has_more: false,
  }
}

// ── Anthropic shape ──────────────────────────────────────────────────────────

interface CapabilitySupport {
  supported: boolean
}

export interface AnthropicModel {
  id: string
  type: "model"
  display_name: string
  description?: string
  created_at: string
  max_input_tokens: number
  max_tokens: number
  capabilities: {
    image_input: CapabilitySupport
    pdf_input: CapabilitySupport
    structured_outputs: CapabilitySupport
    thinking: CapabilitySupport
  }
  modelfile?: ModelfileMark
}

export interface AnthropicModelList {
  data: Array<AnthropicModel>
  first_id: string | null
  has_more: boolean
  last_id: string | null
}

export function toAnthropicModel(listed: ListedModel): AnthropicModel {
  const { model } = listed
  const { supports } = model.capabilities
  const thinkingSupported =
    supports.adaptive_thinking === true
    || (supports.reasoning_effort?.length ?? 0) > 0
  return {
    id: forwardId(model.id),
    type: "model",
    ...toDiscoveryMetadata(model),
    // Anthropic permits an epoch when the release date is unknown; the Copilot
    // catalog doesn't carry one.
    created_at: EPOCH_ISO,
    capabilities: {
      image_input: { supported: supports.vision === true },
      pdf_input: { supported: false },
      structured_outputs: { supported: supports.structured_outputs === true },
      thinking: { supported: thinkingSupported },
    },
    ...modelfileField(listed),
  }
}

/** Whether `/v1/messages` can serve the model: it has an endpoint the proxy
 *  routes inference to. Image, decisions and embeddings models don't. */
function servesMessages(model: Model): boolean {
  return (model.supported_endpoints ?? []).some((endpoint) =>
    ROUTABLE_ENDPOINTS.has(endpoint),
  )
}

/** The Anthropic listing holds only models `/v1/messages` can serve. */
export function anthropicModelList(
  models: Array<ListedModel>,
): AnthropicModelList {
  const data = models
    .filter((listed) => servesMessages(listed.model))
    .map((listed) => toAnthropicModel(listed))
  return {
    data,
    first_id: data[0]?.id ?? null,
    has_more: false,
    last_id: data.at(-1)?.id ?? null,
  }
}

// ── Protocol negotiation ─────────────────────────────────────────────────────

/**
 * Decide which wire shape a client wants. Anthropic clients send an
 * `anthropic-version` or `anthropic-beta` header on requests; Claude Desktop /
 * Claude Code / the anthropic SDK also carry an `anthropic/…` or `claude…`
 * user-agent. Anything else — including `x-api-key` alone (which Maximal's
 * auth middleware accepts from any client) or no signal at all — gets the
 * historical OpenAI default.
 */
export function prefersAnthropicModels(headers: Headers): boolean {
  if (
    headers.get("anthropic-version")?.trim()
    || headers.get("anthropic-beta")?.trim()
  ) {
    return true
  }
  const ua = headers.get("user-agent")?.toLowerCase() ?? ""
  return ua.startsWith("anthropic/") || ua.startsWith("claude")
}
