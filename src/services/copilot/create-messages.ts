import consola from "consola"
import { events } from "fetch-event-stream"

import type {
  AnthropicMessagesPayload,
  AnthropicResponse,
} from "~/lib/models/anthropic-types"

import {
  copilotBaseUrl,
  prepareMessageProxyHeaders,
} from "~/lib/config/api-config"
import { clientHeader } from "~/lib/http/request-context"
import { ANTHROPIC_API_VERSION } from "~/lib/models/anthropic-types"
import { retryWithoutRefusedSampling } from "~/lib/models/modelfile-apply"
import { parseUserIdMetadata } from "~/lib/platform/utils"
import { state } from "~/lib/runtime-state/state"

import type { CopilotCallOptions } from "./upstream-request"

import { messagesInitiator } from "./agent-initiator"
import {
  contextManagementStrategy,
  getObservedContextManagementSupport,
  observeContextManagementSupport,
} from "./context-management-capabilities"
import {
  buildCopilotHeaders,
  finishUpstreamResponse,
  sendCopilotRequest,
  requireCopilotToken,
} from "./upstream-request"

export type MessagesStream = ReturnType<typeof events>
export type CreateMessagesReturn = AnthropicResponse | MessagesStream

const INTERLEAVED_THINKING_BETA = "interleaved-thinking-2025-05-14"
// The client's beta families that Copilot honors, matched with any date
// suffix so a re-dated beta still gets through; the rest are dropped. Without
// `per-turn-control` Copilot 400s a per-turn `role: "system"` message carrying
// `output_config` (Claude Code sends one each turn), and without
// `thinking-display-updates` it 400s `thinking.display: "updates"`. Only betas
// the client sent are forwarded; none are added.
const allowedAnthropicBetaFamilies = new Set([
  "interleaved-thinking",
  "context-management",
  "advanced-tool-use",
  "per-turn-control",
  "thinking-display-updates",
])

/** `context-management-2025-06-27` → `context-management`; `null` without a
 *  date suffix. */
const betaFamily = (beta: string): string | null => {
  const match = /^(.+)-\d{4}-\d{2}-\d{2}$/u.exec(beta)
  return match ? match[1] : null
}

const withoutContextManagementBeta = (
  header: string | undefined,
): string | undefined => {
  if (!header) return undefined
  const retained = header
    .split(",")
    .map((item) => item.trim())
    .filter(
      (item) => item.length > 0 && betaFamily(item) !== "context-management",
    )
  return retained.length > 0 ? retained.join(",") : undefined
}

const withoutContextManagement = (
  payload: AnthropicMessagesPayload,
): AnthropicMessagesPayload => {
  const { context_management: _contextManagement, ...rest } = payload
  return rest
}

const isContextManagementRejection = async (
  response: Response,
): Promise<boolean> => {
  if (response.status !== 400) return false
  const body = await response.clone().text()
  return /context[_-]management/iu.test(body)
}

const buildAnthropicBetaHeader = (
  anthropicBetaHeader: string | undefined,
  thinking: AnthropicMessagesPayload["thinking"],
): string | undefined => {
  const isAdaptiveThinking = thinking?.type === "adaptive"

  if (anthropicBetaHeader) {
    const filteredBeta = anthropicBetaHeader
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .filter((item) =>
        allowedAnthropicBetaFamilies.has(betaFamily(item) ?? ""),
      )

    if (filteredBeta.length > 0) {
      return filteredBeta.join(",")
    }

    return undefined
  }

  if (thinking?.budget_tokens && !isAdaptiveThinking) {
    return INTERLEAVED_THINKING_BETA
  }

  return undefined
}

type ContextManagementScope = Parameters<
  typeof observeContextManagementSupport
>[0]

const resolveContextCompatibility = (
  payload: AnthropicMessagesPayload,
  baseUrl: string,
): {
  capabilityScope: ContextManagementScope | null
  omitContextManagement: boolean
  requestPayload: AnthropicMessagesPayload
} => {
  const strategy = contextManagementStrategy(payload.context_management)
  const capabilityScope =
    strategy ?
      {
        account: state.userName ?? "unknown",
        host: baseUrl,
        model: payload.model,
        strategy,
      }
    : null
  const advertisedSupport = state.models?.data.find(
    (model) => model.id === payload.model,
  )?.capabilities.supports.context_editing
  const observedSupport =
    capabilityScope ?
      getObservedContextManagementSupport(capabilityScope)
    : null
  const omitContextManagement =
    advertisedSupport === false || observedSupport === "rejected"

  return {
    capabilityScope,
    omitContextManagement,
    requestPayload:
      omitContextManagement ? withoutContextManagement(payload) : payload,
  }
}

interface ContextFallbackRequest {
  baseUrl: string
  headers: Record<string, string>
  payload: AnthropicMessagesPayload
  requestPayload: AnthropicMessagesPayload
  capabilityScope: ContextManagementScope | null
  omitContextManagement: boolean
}

/** The upstream's answer, and the body and headers that got it: the
 *  context-management fallback's, when that ran. */
interface ContextFallbackResult {
  response: Response
  sentPayload: AnthropicMessagesPayload
  sentHeaders: Record<string, string>
}

const sendWithContextFallback = async ({
  baseUrl,
  headers,
  payload,
  requestPayload,
  capabilityScope,
  omitContextManagement,
}: ContextFallbackRequest): Promise<ContextFallbackResult> => {
  const requestUrl = `${baseUrl}/v1/messages`
  const response = await sendCopilotRequest(requestUrl, {
    method: "POST",
    headers,
    body: JSON.stringify(requestPayload),
  })
  const first = { response, sentPayload: requestPayload, sentHeaders: headers }

  if (response.ok && capabilityScope && !omitContextManagement) {
    observeContextManagementSupport(capabilityScope, "supported")
    return first
  }
  if (
    !capabilityScope
    || omitContextManagement
    || !(await isContextManagementRejection(response))
  ) {
    return first
  }

  observeContextManagementSupport(capabilityScope, "rejected")
  consola.warn("Copilot rejected context_management; retrying once without it")
  const retryHeaders = { ...headers }
  const retryBeta = withoutContextManagementBeta(retryHeaders["anthropic-beta"])
  if (retryBeta) {
    retryHeaders["anthropic-beta"] = retryBeta
  } else {
    delete retryHeaders["anthropic-beta"]
  }
  const retryPayload = withoutContextManagement(payload)
  return {
    response: await sendCopilotRequest(requestUrl, {
      method: "POST",
      headers: retryHeaders,
      body: JSON.stringify(retryPayload),
    }),
    sentPayload: retryPayload,
    sentHeaders: retryHeaders,
  }
}

export const createMessages = async (
  payload: AnthropicMessagesPayload,
  anthropicBetaHeader: string | undefined,
  options: CopilotCallOptions,
): Promise<CreateMessagesReturn> => {
  requireCopilotToken()

  const baseUrl = copilotBaseUrl(state)
  const { capabilityScope, omitContextManagement, requestPayload } =
    resolveContextCompatibility(payload, baseUrl)

  const enableVision = requestPayload.messages.some((message) => {
    if (!Array.isArray(message.content)) return false
    return message.content.some(
      (block) =>
        block.type === "image"
        || (block.type === "tool_result"
          && Array.isArray(block.content)
          && block.content.some((inner) => inner.type === "image")),
    )
  })

  const headers = buildCopilotHeaders(state, {
    ...options,
    vision: enableVision,
    initiator: messagesInitiator(requestPayload),
  })

  const { safetyIdentifier, sessionId } = parseUserIdMetadata(
    requestPayload.metadata?.user_id,
  )
  // from claude code
  // claude-opus-4.8 WAF rejects the Claude-Code user-agent unless
  // copilot-integration-id is also present. prepareMessageProxyHeaders
  // sets the Claude-Code UA without that header, triggering a 403 on 4.8
  // but not on 4.7. Skip it for 4.8 until Copilot upstream is fixed.
  if (
    safetyIdentifier
    && sessionId
    && !requestPayload.model.startsWith("claude-opus-4.8")
  ) {
    prepareMessageProxyHeaders(headers)
  }

  // align with vscode copilot extension anthropic-beta
  const anthropicBeta = buildAnthropicBetaHeader(
    omitContextManagement ?
      withoutContextManagementBeta(anthropicBetaHeader)
    : anthropicBetaHeader,
    requestPayload.thinking,
  )
  if (anthropicBeta) {
    headers["anthropic-beta"] = anthropicBeta
  }
  // The client's version, as VS Code's Claude agent forwards it; the floor
  // when the client sent none.
  headers["anthropic-version"] =
    clientHeader("anthropic-version") ?? ANTHROPIC_API_VERSION

  consola.log(`<-- model: ${requestPayload.model}`)

  const first = await sendWithContextFallback({
    baseUrl,
    headers,
    payload,
    requestPayload,
    capabilityScope,
    omitContextManagement,
  })
  // A refusal retry resends what was last sent: without context_management
  // when the fallback above already dropped it.
  const response = await retryWithoutRefusedSampling(
    first.response,
    first.sentPayload,
    (body) =>
      sendCopilotRequest(`${baseUrl}/v1/messages`, {
        method: "POST",
        headers: first.sentHeaders,
        body: JSON.stringify(body),
      }),
  )

  return finishUpstreamResponse<AnthropicResponse>(response, {
    stream: Boolean(requestPayload.stream),
    errorMessage: "Failed to create messages",
    call: { endpoint: "/v1/messages", model: requestPayload.model },
  })
}
