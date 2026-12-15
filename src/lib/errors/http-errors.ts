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

/**
 * Copilot refused a request for its credential (401, or a 403 naming the
 * account's entitlement) after the request was resent with a fresh Copilot
 * token, or (403) on the first try. Unlike `CopilotAuthFatalError`, this says
 * nothing sure about the GitHub sign-in, which only the token endpoint can
 * reject, so the account is kept. Never answered as 401/403: a client that
 * gets its key from an `apiKeyHelper` would blame its Maximal key.
 */
export class CopilotRefusedError extends Error {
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

/**
 * There is no upstream to forward to: Maximal has no GitHub sign-in.
 * Thrown by `requireGithubAuth`. Its own response is the
 * `401 { error: "not_authenticated", hint }` contract the Dashboard reads
 * (`/usage`); the inference routes' error handler answers in the client's
 * format instead.
 */
export class NoUpstreamError extends HTTPException {
  readonly reason = "not-signed-in" as const

  constructor() {
    super(401, {
      message: "Maximal isn't signed in to GitHub.",
      res: Response.json(
        { error: "not_authenticated", hint: NOT_SIGNED_IN_HINT },
        { status: 401 },
      ),
    })
  }
}

/** What a client is told while Maximal can't reach Copilot. */
export const COPILOT_UNREACHABLE_REPLY =
  "Maximal is trying to reach GitHub Copilot, it will retry in the background."

/** Seconds a client may wait before trying again: the retry cadence of the
 *  refresh loop and the registry adoption watcher. */
export const COPILOT_UNREACHABLE_RETRY_SECONDS = 15

/**
 * Maximal has a GitHub sign-in but can't reach Copilot with it right now:
 * GitHub couldn't be reached to mint a Copilot token, or the request's own
 * connection to Copilot failed. Nothing is wrong with the sign-in, and
 * Maximal is retrying. Its own response is
 * `503 { error: "copilot_unreachable", hint }`; an inference route's error
 * handler answers in the client's format instead (`proxy-errors.ts`).
 */
export class CopilotUnreachableError extends HTTPException {
  readonly reason = "copilot-unreachable" as const

  constructor(options?: { cause?: unknown }) {
    super(503, {
      message: "Maximal can't reach GitHub Copilot.",
      cause: options?.cause,
      res: Response.json(
        { error: "copilot_unreachable", hint: COPILOT_UNREACHABLE_REPLY },
        {
          status: 503,
          headers: {
            "retry-after": String(COPILOT_UNREACHABLE_RETRY_SECONDS),
          },
        },
      ),
    })
  }
}
