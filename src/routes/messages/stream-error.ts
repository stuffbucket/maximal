/**
 * Mid-stream error reporting for the three `/v1/messages` upstream flows.
 *
 * Extracted into its own module (rather than living in `api-flows.ts`) so it
 * can be unit-tested directly: `api-flows.ts` is `mock.module`-replaced by
 * dispatch tests, and Bun installs those mocks at load time for the whole
 * worker — importing this helper through `api-flows` would yield the stub. A
 * dedicated module nobody mocks keeps the behavior testable in isolation.
 */

import type { ConsolaInstance } from "consola"
import type { SSEStreamingApi } from "hono/streaming"

import {
  CopilotAuthFatalError,
  CopilotConnectionLostError,
  CopilotRefusedError,
  CopilotUnreachableError,
  NoUpstreamError,
} from "~/lib/errors/http-errors"
import { PROXY_ERROR_REWRITES } from "~/lib/errors/proxy-error-rewrites"
import { applyRewrites, baseReply } from "~/lib/errors/proxy-errors"
import { buildErrorEvent } from "~/routes/messages/responses-stream-translation"

export type StreamFlow =
  | "chat_completions"
  | "responses"
  | "messages"
  | "web_tools"

/**
 * Emit a clean Anthropic-shaped `error` event when an upstream stream throws
 * or drops mid-flight (network reset, premature close, a JSON.parse on a
 * truncated chunk). Without this, the SSE response would just close with no
 * terminal event — the client (Claude Code / the SDK) sees a hung or silently
 * truncated message and can't tell a successful short reply from a failure.
 *
 * An upstream drop is `api_error`, never `overloaded_error` (see
 * `isProxyDefect`). The event goes through the Anthropic wire's error rewrites
 * (`proxy-error-rewrites.ts`), like the inference routes' other errors; the
 * route's `onError` can't change a response that has started.
 *
 * Best-effort: if even the error write fails (socket already gone), we log and
 * move on — there's nothing left to tell the client. `streamSSE` closes the
 * response when the calling callback returns.
 */
export const emitStreamError = async (
  stream: SSEStreamingApi,
  logger: ConsolaInstance,
  ctx: { error: unknown; flow: StreamFlow },
): Promise<void> => {
  const { error, flow } = ctx
  const message = error instanceof Error ? error.message : String(error)
  logger.error(`Upstream ${flow} stream failed mid-flight: ${message}`)
  const event = { wire: "anthropic", error } as const
  const reply = applyRewrites(
    isMaximalError(error) ?
      baseReply(event)
    : {
        status: isProxyDefect(error) ? 500 : 502,
        type: "api_error",
        message: `Upstream stream ended unexpectedly: ${message}`,
      },
    event,
    PROXY_ERROR_REWRITES.anthropic,
  )
  const errorEvent = buildErrorEvent(reply.message, reply.type)
  try {
    await stream.writeSSE({
      event: errorEvent.type,
      data: JSON.stringify(errorEvent),
    })
  } catch (writeError) {
    logger.warn(
      "Could not write stream-error event (client may have disconnected)",
      writeError,
    )
  }
}

/** A later upstream call of the flow (a tool loop's next turn) failed with
 *  one of Maximal's own errors: the same reply as before a stream starts. */
function isMaximalError(error: unknown): boolean {
  return (
    error instanceof CopilotUnreachableError
    || error instanceof CopilotConnectionLostError
    || error instanceof CopilotRefusedError
    || error instanceof CopilotAuthFatalError
    || error instanceof NoUpstreamError
  )
}

/**
 * A failure in our own translation code rather than the upstream stream.
 * Both are `api_error`, never `overloaded_error`: Claude Code reads that as
 * Anthropic at capacity and switches models. A defect is a 500, an upstream
 * drop a 502. Matches
 * the engine's own wording for a bad property access or call — anything else
 * (resets, premature close, truncated JSON) is treated as upstream.
 */
function isProxyDefect(error: unknown): boolean {
  if (error instanceof ReferenceError || error instanceof RangeError) {
    return true
  }
  return (
    error instanceof TypeError
    && /is not a function|is not an object|cannot read propert|is undefined|is null/i.test(
      error.message,
    )
  )
}
