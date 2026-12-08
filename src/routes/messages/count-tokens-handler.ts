import type { Context } from "hono"

import consola from "consola"

import {
  anthropicMessagesConfig,
  getAnthropicApiKey,
  getClaudeTokenMultiplier,
  getConfig,
} from "~/lib/config/config"
import { sendRequest } from "~/lib/http/send-request"
import { reverseId } from "~/lib/models/anthropic-id-rewrite"
import { resolveAnthropicModelAlias } from "~/lib/models/anthropic-model-aliases"
import {
  type AnthropicMessagesPayload,
  ANTHROPIC_API_VERSION,
} from "~/lib/models/anthropic-types"
import { modelMappingErrorBody } from "~/lib/models/model-mapping"
import { applyModelfilePrompt } from "~/lib/models/modelfile-apply"
import { prepareModelfileContext } from "~/lib/models/modelfile-prepare"
import { modelfiles } from "~/lib/models/modelfiles"
import { getTokenCount } from "~/lib/models/tokenizer"
import { state } from "~/lib/runtime-state/state"

import { findEndpointModel } from "../../lib/models/models"
import { translateToOpenAI } from "./non-stream-translation"
import {
  stripToolReferenceTurnBoundary,
  stripUnsupportedClaudeCodeTools,
  stripUnsupportedTopLevelAnthropicFields,
} from "./preprocess"

/**
 * Forwards token counting to Anthropic's real /v1/messages/count_tokens endpoint.
 * Returns the result on success, or null to fall through to estimation.
 */
async function countTokensViaAnthropic(
  c: Context,
  payload: AnthropicMessagesPayload,
): Promise<Response | null> {
  if (!payload.model.startsWith("claude")) return null

  // Presence check only — the key itself is read + attached inside the
  // mechanism (host-inferred for api.anthropic.com); this handler never sees it.
  if (!getAnthropicApiKey()) return null

  // Copilot uses dotted names (claude-opus-4.6) but Anthropic requires dashes (claude-opus-4-6)
  const model = payload.model.replaceAll(".", "-")
  const { context_management: _contextManagement, ...forwardPayload } = payload

  const res = await sendRequest(
    "https://api.anthropic.com/v1/messages/count_tokens",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-version": ANTHROPIC_API_VERSION,
        "anthropic-beta": "token-counting-2024-11-01",
      },
      body: JSON.stringify({ ...forwardPayload, model }),
    },
  )

  if (!res.ok) {
    consola.warn(
      "Anthropic count_tokens failed:",
      res.status,
      await res.text().catch(() => ""),
      "- falling back to estimation",
    )
    return null
  }

  const result = (await res.json()) as { input_tokens: number }
  consola.info("Token count (Anthropic API):", result.input_tokens)
  return c.json(result)
}

/**
 * Handles token counting for Anthropic messages.
 *
 * When an Anthropic API key is available (via config or ANTHROPIC_API_KEY env var)
 * and the model is a Claude model, forwards to Anthropic's free /v1/messages/count_tokens
 * endpoint for accurate counts. Otherwise falls back to GPT tokenizer estimation.
 */
// Mapping validation adds one guarded branch before endpoint selection.
// eslint-disable-next-line complexity
export async function handleCountTokens(c: Context) {
  try {
    const anthropicPayload = await c.req.json<AnthropicMessagesPayload>()
    stripUnsupportedTopLevelAnthropicFields(anthropicPayload)
    stripUnsupportedClaudeCodeTools(
      anthropicPayload,
      c.req.header("user-agent"),
    )
    stripToolReferenceTurnBoundary(anthropicPayload)

    // Reverse the dash-date sentinel form (added by /v1/models for Claude
    // Desktop's normalizer) back to Copilot's original dot-form before any
    // model lookup happens.
    anthropicPayload.model = reverseId(anthropicPayload.model)
    await prepareModelfileContext(anthropicPayload.model)
    const config = getConfig()
    const mapping = resolveAnthropicModelAlias({
      requestedModel: anthropicPayload.model,
      rules: config.modelMappings ?? [],
      config: anthropicMessagesConfig(config),
      models: state.models?.data ?? [],
      modelfiles: modelfiles(),
    })
    if (mapping.status === "invalid-target") {
      return c.json(modelMappingErrorBody(mapping), 400)
    }
    // A Modelfile counts against its FROM model: a long-context variant its
    // num_ctx picked has the same tokenizer, but no Anthropic model id.
    anthropicPayload.model =
      mapping.status === "resolved" && mapping.modelfile ?
        reverseId(mapping.modelfile.from)
      : mapping.resolvedModel
    // Its SYSTEM and example turns are part of what the model reads.
    if (mapping.status === "resolved" && mapping.modelfile) {
      applyModelfilePrompt(anthropicPayload, mapping.modelfile)
    }

    // Try Anthropic's real endpoint first (Claude models only)
    const anthropicResult = await countTokensViaAnthropic(c, anthropicPayload)
    if (anthropicResult) return anthropicResult

    // Fallback: GPT tokenizer estimation (also used for non-Claude models)
    const anthropicBeta = c.req.header("anthropic-beta")

    const openAIPayload = translateToOpenAI(anthropicPayload)

    const selectedModel = findEndpointModel(anthropicPayload.model)
    anthropicPayload.model = selectedModel?.id ?? anthropicPayload.model

    if (!selectedModel) {
      consola.warn("Model not found, returning default token count")
      return c.json({
        input_tokens: 1,
      })
    }

    const tokenCount = await getTokenCount(openAIPayload, selectedModel)

    if (anthropicPayload.tools && anthropicPayload.tools.length > 0) {
      let addToolSystemPromptCount = false
      if (anthropicBeta) {
        const toolsLength = anthropicPayload.tools.length
        addToolSystemPromptCount = !anthropicPayload.tools.some(
          (tool) =>
            tool.name.startsWith("mcp__")
            || (tool.name === "Skill" && toolsLength === 1),
        )
      }
      if (addToolSystemPromptCount) {
        if (anthropicPayload.model.startsWith("claude")) {
          // https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/overview#pricing
          tokenCount.input = tokenCount.input + 346
        } else if (anthropicPayload.model.startsWith("grok")) {
          tokenCount.input = tokenCount.input + 120
        }
      }
    }

    let finalTokenCount = tokenCount.input + tokenCount.output
    if (anthropicPayload.model.startsWith("claude")) {
      finalTokenCount = Math.round(finalTokenCount * getClaudeTokenMultiplier())
    }

    consola.info("Token count:", finalTokenCount)

    return c.json({
      input_tokens: finalTokenCount,
    })
  } catch (error) {
    consola.error("Error counting tokens:", error)
    return c.json({
      input_tokens: 1,
    })
  }
}
