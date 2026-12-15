import consola from "consola"
import { events } from "fetch-event-stream"

import type { CompactType } from "~/lib/models/compact"
import type { State } from "~/lib/runtime-state/state"
import type { SubagentMarker } from "~/lib/runtime-state/subagent"

import { isCopilotOutage } from "~/lib/auth/copilot-reachability"
import { renewCopilotToken } from "~/lib/auth/token"
import { observeCopilotQuotaHeaders } from "~/lib/budget/copilot-windows"
import {
  copilotHeaders,
  prepareForCompact,
  prepareInteractionHeaders,
} from "~/lib/config/api-config"
import {
  isAuthFatal,
  parseCopilotErrorBody,
} from "~/lib/errors/copilot-error-parser"
import { logCopilotRateLimits } from "~/lib/errors/copilot-rate-limit"
import {
  CopilotAuthFatalError,
  CopilotRefusedError,
  CopilotUnreachableError,
  HTTPError,
  type UpstreamCall,
} from "~/lib/errors/http-errors"
import { sendRequest, type SendRequestInit } from "~/lib/http/send-request"
import { notifyUser } from "~/lib/notify/notify-user"
import {
  clearLastUpstreamRejection,
  setLastUpstreamRejection,
  state,
} from "~/lib/runtime-state/state"

import type { Initiator } from "./agent-initiator"

/** The id of the Copilot upstream provider: on `HTTPError.call.provider`, in
 *  usage rows and as the provider-plugin registry key. */
export const COPILOT_PROVIDER_ID = "copilot"

/**
 * Options shared by every member of the `create*` upstream family.
 *
 * Each endpoint extends this with its own extras (e.g. Responses adds
 * `vision`/`initiator`, Messages adds a positional `anthropicBetaHeader`), but
 * the interaction/session/compact/subagent plumbing is identical and lives
 * here so it can't drift.
 */
export interface CopilotCallOptions {
  subagentMarker?: SubagentMarker | null
  requestId: string
  sessionId?: string
  compactType?: CompactType
}

/**
 * Asserts the Copilot token is present and returns it narrowed to non-null.
 * Every builder needs this before it can construct headers.
 */
export const requireCopilotToken = (): string => {
  if (!state.copilotToken) throw new Error("Copilot token not found")
  return state.copilotToken
}

/**
 * Builds the header set shared by the three chat/message/response builders:
 * the base Copilot headers, the `x-initiator` billing header, and the
 * interaction + compact headers. Callers add endpoint-specific headers
 * (anthropic-beta, messages-proxy, …) to the returned record afterwards.
 *
 * Token attachment is deliberately NOT done here — the Authorization header is
 * attached by the single mechanism in `send-request.ts` (ADR-0001).
 */
export const buildCopilotHeaders = (
  callState: State,
  options: CopilotCallOptions & { initiator: Initiator; vision: boolean },
): Record<string, string> => {
  const headers: Record<string, string> = {
    ...copilotHeaders(callState, options.requestId, options.vision),
    "x-initiator": options.initiator,
  }

  prepareInteractionHeaders(
    options.sessionId,
    Boolean(options.subagentMarker),
    headers,
  )

  prepareForCompact(headers, options.compactType)

  return headers
}

/**
 * Send a request to Copilot. A 401 is first a question about the Copilot
 * token, not the sign-in: mint a new one with the saved GitHub token
 * (`renewCopilotToken`, one mint for a burst) and resend once. The resend's
 * answer stands, so a second 401 reaches `finishUpstreamResponse` as
 * auth-fatal. A mint GitHub refused throws its `CopilotAuthFatalError` (the
 * account is already degraded); a mint that couldn't reach GitHub throws
 * `CopilotUnreachableError`. Nothing of this call has gone to the client yet,
 * so resending is safe. `send` swaps the transport (tests, the Copilot
 * provider's seam).
 */
export const sendCopilotRequest = async (
  url: string,
  init: SendRequestInit,
  send: typeof sendRequest = sendRequest,
): Promise<Response> => {
  const bearer = state.copilotToken
  const response = await send(url, init)
  if (response.status !== 401 || !state.githubToken) return response
  await response.body?.cancel()
  try {
    await renewCopilotToken(bearer)
  } catch (error) {
    if (error instanceof CopilotAuthFatalError) throw error
    throw new CopilotUnreachableError({ cause: error })
  }
  return send(url, init)
}

/** A Copilot refusal of each kind notifies at most this often, however
 *  often successes in between clear the Account banner. */
const REJECTION_NOTICE_COOLDOWN_MS = 10 * 60_000

/** The notice for a Copilot refusal the person can act on or should know
 *  about: quota or billing (402), a rate limit (429) or trouble on Copilot's
 *  side (5xx). Other refusals are about the one request, and the app that
 *  sent it shows them. */
function rejectionNotice(status: number) {
  if (status === 402) return "copilot-quota"
  if (status === 429) return "copilot-rate-limited"
  if (status >= 500) return "copilot-server-error"
  return undefined
}

function notifyRejection(status: number, message: string): void {
  const code = rejectionNotice(status)
  if (code === undefined) return
  // Refreshes are failing too: that outage has one notice, told there
  // (copilot-reachability.ts).
  if (code === "copilot-server-error" && isCopilotOutage()) return
  notifyUser({
    code,
    params: {},
    message: `Copilot refused a request (HTTP ${status}): ${message}`,
    cooldownMs: REJECTION_NOTICE_COOLDOWN_MS,
  })
}

/**
 * Shared tail of every upstream call: log rate limits, record the quota
 * windows Copilot reports (`x-quota-snapshot-*`), translate a non-OK
 * response into the right error (a credential refusal vs generic) while recording the
 * last upstream rejection, then either hand back the SSE stream (when the
 * payload requested streaming) or the parsed JSON body.
 *
 * `stream` is the caller's already-resolved streaming flag so this helper
 * stays agnostic to how each payload spells it. `call` names the endpoint and
 * model, carried on the `HTTPError` so the error advice can tell a model that
 * doesn't serve this endpoint from one the plan lacks.
 */
export const finishUpstreamResponse = async <T>(
  response: Response,
  {
    stream,
    errorMessage,
    call,
  }: { stream: boolean; errorMessage: string; call: UpstreamCall },
): Promise<T | ReturnType<typeof events>> => {
  logCopilotRateLimits(response.headers)
  observeCopilotQuotaHeaders(response.headers)

  if (!response.ok) {
    consola.error(errorMessage, response)
    const body = await response.clone().text()
    const parsed = parseCopilotErrorBody(body)
    setLastUpstreamRejection({
      message: parsed.message,
      remediationUrl: parsed.remediationUrl,
      status: response.status,
    })
    if (isAuthFatal(response.status, parsed)) {
      // A 401 got here only with a freshly minted token (sendCopilotRequest).
      consola.warn(
        `Copilot refused a request for its credential (HTTP ${response.status}${response.status === 401 ? ", with a fresh token" : ""}); keeping the sign-in: ${parsed.message}`,
      )
      throw new CopilotRefusedError(
        parsed.message,
        response.status,
        parsed.remediationUrl,
      )
    }
    notifyRejection(response.status, parsed.message)
    throw new HTTPError(errorMessage, response, {
      provider: COPILOT_PROVIDER_ID,
      ...call,
    })
  }

  clearLastUpstreamRejection()

  if (stream) {
    return events(response)
  }

  return (await response.json()) as T
}
