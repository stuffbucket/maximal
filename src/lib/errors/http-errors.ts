/**
 * The errors the proxy raises and the inference routes' error handler
 * (`proxy-errors.ts`) turns into client replies. Kept apart from
 * `error.ts` so that handler can use them without an import cycle.
 */

import { HTTPException } from "hono/http-exception"

/** The call an upstream error answered: the provider, the endpoint path as the
 *  model catalog's `supported_endpoints` spells it (`/chat/completions`,
 *  `/v1/images/generations`, ...) and the model the request named. */
export interface UpstreamCall {
  /** The upstream provider that answered (`"copilot"`); set on every
   *  Copilot call. */
  provider?: string
  endpoint: string
  model?: string
}

/** The upstream answered with an error; `response` is its response and
 *  `call`, when known, the request it refused. */
export class HTTPError extends Error {
  response: Response
  call?: UpstreamCall

  constructor(message: string, response: Response, call?: UpstreamCall) {
    super(message)
    this.response = response
    this.call = call
  }
}

/**
 * Thrown when GHCP rejects our GitHub token at the Copilot exchange
 * (401/403). Carries the upstream message and any remediation URL
 * (e.g. updated Copilot TOS, license-management page) so the auth
 * controller can stash both for the Settings UI to render.
 *
 * Distinct from HTTPError because the action is fixed: clear the
 * token, stop the refresh loop, show the user how to recover. The
 * refresh loop and setup path discriminate on this type.
 */
export class CopilotAuthFatalError extends Error {
  status: number
  remediationUrl: string | null

  constructor(message: string, status: number, remediationUrl: string | null) {
    super(message)
    this.status = status
    this.remediationUrl = remediationUrl
  }
}

export const NOT_SIGNED_IN_HINT =
  "Open Settings → Account to sign in, or run `maximal auth`."

export const RECONNECTING_HINT =
  "Maximal can't reach GitHub Copilot yet and keeps trying. Try again shortly."

/** How often a saved sign-in that couldn't reach Copilot is retried
 *  (`registry-adoption.ts`), sent as `Retry-After` while it reconnects. */
export const RECONNECT_RETRY_SECONDS = 15

/** Why there is no upstream: no GitHub sign-in, or a saved sign-in waiting
 *  for Copilot to be reachable (offline at boot, GitHub 5xx). */
export type NoUpstreamReason = "not-signed-in" | "reconnecting"

/**
 * There is no upstream to forward to. Thrown by `requireGithubAuth`. Its own
 * response is the `401 { error: "not_authenticated", hint }` contract the
 * Dashboard reads (`/usage`), or, while reconnecting, a retryable
 * `503 { error: "copilot_unreachable", hint }` with `Retry-After`; the
 * inference routes' error handler answers in the client's format instead.
 */
export class NoUpstreamError extends HTTPException {
  readonly reason: NoUpstreamReason

  constructor(reason: NoUpstreamReason = "not-signed-in") {
    super(reason === "reconnecting" ? 503 : 401, {
      message:
        reason === "reconnecting" ?
          "Maximal can't reach GitHub Copilot yet."
        : "Maximal isn't signed in to GitHub.",
      res: noUpstreamResponse(reason),
    })
    this.reason = reason
  }
}

function noUpstreamResponse(reason: NoUpstreamReason): Response {
  if (reason === "reconnecting") {
    return Response.json(
      { error: "copilot_unreachable", hint: RECONNECTING_HINT },
      {
        status: 503,
        headers: { "retry-after": String(RECONNECT_RETRY_SECONDS) },
      },
    )
  }
  return Response.json(
    { error: "not_authenticated", hint: NOT_SIGNED_IN_HINT },
    { status: 401 },
  )
}
