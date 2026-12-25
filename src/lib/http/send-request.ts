/**
 * The single authenticated-HTTP mechanism.
 *
 * Every outbound request that carries a credential funnels through one `fetch`
 * sink here, and the mechanism — not the caller — decides which credential to
 * attach. The rule is: **the destination host determines the credential.** For
 * the four fixed first-party hosts (Copilot, GitHub API, direct Anthropic, and
 * the unauthenticated GitHub OAuth endpoints) the caller passes only a URL, and
 * `attachHostAuth` maps host → token + scheme. A caller therefore cannot select
 * the wrong credential — there is no credential argument to get wrong.
 *
 * The one case the host cannot resolve is the config-selected passthrough
 * provider (`/:provider/*`): its base URL is arbitrary user config, so the
 * resolved `ResolvedProviderConfig` (host + key + scheme, bundled) is passed to
 * `sendProviderRequest`. That is supplying the credential *object*, not choosing
 * among ambiguous labels.
 *
 * Either way, the token is read and turned into an `Authorization` / `x-api-key`
 * header on a function-local `Headers` that is never returned; callers get a
 * `Response` out. This is also the single CodeQL `js/file-access-to-http` sink.
 * The invariant "tokens are attached only here" is enforced by an ESLint
 * `no-restricted-syntax` rule (see `eslint.config.js`). See ADR-0001.
 */

import type { ResolvedProviderConfig } from "~/lib/config/config"

import {
  copilotBaseUrl,
  getGitHubApiBaseUrl,
  isOpencodeOauthApp,
} from "~/lib/config/api-config"
import { getAnthropicApiKey } from "~/lib/config/config"
import { HTTPError } from "~/lib/errors/http-errors"
import {
  clipBody,
  spine,
  spineBodies,
  spineOn,
  spineUrl,
  tapResponse,
} from "~/lib/http/spine"
import { createHandlerLogger } from "~/lib/platform/logger"
import { state } from "~/lib/runtime-state/state"

const ANTHROPIC_API_BASE_URL = "https://api.anthropic.com"
let copilotTransportLog: ReturnType<typeof createHandlerLogger> | undefined

export interface SendRequestInit extends Omit<RequestInit, "headers"> {
  /** Request-specific NON-secret headers only. The mechanism attaches auth. */
  headers?: Record<string, string>
  /** Abort after this many ms via `AbortSignal.timeout`. Explicit `signal` wins. */
  timeoutMs?: number
  /**
   * Override the GitHub token for a GitHub-API request. Used only during
   * sign-in, to validate a candidate token before it is committed to `state`.
   * Supplies a *value* the mechanism can't yet read from state — it does not
   * change which credential the host selects.
   */
  githubToken?: string
  /**
   * Use this Anthropic key for a direct-Anthropic request instead of the
   * usual config-then-environment one. For a lookup that may only use the
   * key configured in Maximal. Like `githubToken`, it supplies a value; the
   * host still selects which credential is attached.
   */
  anthropicApiKey?: string
}

/**
 * Map the destination host to its credential and attach it. The ONLY reader of
 * a token for the wire. Not exported: nothing outside this module can obtain
 * the token or reproduce the auth string. `Headers.set` is case-normalized, so
 * it reliably overwrites any stray auth value a caller may have passed.
 *
 * An unrecognized host (e.g. the GitHub OAuth device/access-token endpoints on
 * `github.com/login/*`, which authenticate via a public client_id in the body)
 * gets no credential — a safe default: a typo'd host fails unauthenticated
 * rather than leaking a token to the wrong place.
 */
/**
 * True iff `url`'s origin (scheme + host + port) exactly equals `baseUrl`'s.
 *
 * Host matching MUST parse the URL and compare origins — never a string
 * prefix. `"https://api.anthropic.com".startsWith`-style checks match hostile
 * lookalikes such as `https://api.anthropic.com.evil.com/…`, which would
 * attach our credential and send it to the attacker's domain
 * (CodeQL js/incomplete-url-substring-sanitization). A URL that fails to parse
 * matches nothing → no credential attached (safe default).
 */
function isSameOrigin(url: string, baseUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(baseUrl).origin
  } catch {
    return false
  }
}

function attachHostAuth(
  url: string,
  headers: Headers,
  overrides: Pick<SendRequestInit, "githubToken" | "anthropicApiKey"> = {},
): void {
  if (isSameOrigin(url, copilotBaseUrl(state))) {
    headers.set("authorization", `Bearer ${state.copilotToken}`)
    return
  }
  if (isSameOrigin(url, getGitHubApiBaseUrl())) {
    const token = overrides.githubToken ?? state.githubToken
    // opencode's GitHub OAuth app expects a Bearer token; the standard
    // (VS Code) identity expects the legacy `token <x>` scheme.
    headers.set(
      "authorization",
      isOpencodeOauthApp() ? `Bearer ${token}` : `token ${token}`,
    )
    return
  }
  if (isSameOrigin(url, ANTHROPIC_API_BASE_URL)) {
    // Direct Anthropic API (count_tokens). Key from config/env/file; callers
    // gate on its presence but never read it.
    const key = overrides.anthropicApiKey ?? getAnthropicApiKey()
    if (key) headers.set("x-api-key", key)
    return
  }
  // Any other host carries no credential.
}

/** Attach a config-selected passthrough provider's credential (see module doc). */
function attachProviderAuth(
  providerConfig: ResolvedProviderConfig,
  headers: Headers,
): void {
  if (providerConfig.authType === "authorization") {
    headers.set("authorization", `Bearer ${providerConfig.apiKey}`)
  } else {
    headers.set("x-api-key", providerConfig.apiKey)
  }
}

/**
 * The ONE fetch sink. Given a URL and an already-authorized `Headers`, send it.
 * The single CodeQL `js/file-access-to-http` suppression lives here.
 */
function dispatch(
  url: string,
  authorized: Headers,
  init: SendRequestInit,
): Promise<Response> {
  const {
    timeoutMs,
    signal,
    headers: _headers,
    githubToken: _token,
    anthropicApiKey: _anthropicKey,
    ...rest
  } = init
  // The spine records header names and the URL without its query, never values.
  const traced = spineOn()
  if (traced) {
    spine("upstream.send", () => ({
      method: rest.method ?? "GET",
      url: spineUrl(url),
      headers: [...authorized.keys()],
      ...(spineBodies() && typeof rest.body === "string" ?
        { body: clipBody(rest.body) }
      : {}),
    }))
  }
  const startedAt = traced ? performance.now() : 0
  const pending = fetch(url, {
    // By design, the single chokepoint reads a 0o600 token or configured
    // provider key and forwards it upstream. See ADR-0001.
    // codeql[js/file-access-to-http]
    ...rest,
    headers: authorized,
    signal:
      signal
      ?? (timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs)),
  })
  return traced ? recordUpstream(pending, startedAt) : pending
}

/** Say how an upstream call ended, then pass the outcome through unchanged. */
async function recordUpstream(
  pending: Promise<Response>,
  startedAt: number,
): Promise<Response> {
  try {
    const response = await pending
    spine("upstream.recv", () => ({
      status: response.status,
      contentType: response.headers.get("content-type"),
      ms: Math.round(performance.now() - startedAt),
    }))
    return tapResponse(response, "upstream.stream", startedAt)
  } catch (error) {
    spine("upstream.error", () => ({
      name: error instanceof Error ? error.name : typeof error,
      message: error instanceof Error ? error.message : String(error),
      ms: Math.round(performance.now() - startedAt),
    }))
    throw error
  }
}

/** Log only known socket failures, without raw errors, URLs, or request data. */
function logCopilotSocketFailure(
  url: string,
  error: unknown,
  elapsedMs: number,
): void {
  if (!(error instanceof Error)) return
  const code = "code" in error ? error.code : undefined
  const knownCode = code === "ECONNRESET" || code === "ConnectionClosed"
  if (
    !knownCode
    && !error.message.startsWith(
      "The socket connection was closed unexpectedly.",
    )
  )
    return
  if (!isSameOrigin(url, copilotBaseUrl(state))) return

  const endpoint = URL.parse(url)?.pathname
  if (
    endpoint !== "/responses"
    && endpoint !== "/v1/messages"
    && endpoint !== "/chat/completions"
  )
    return

  // The logger includes the incoming request's trace ID when available.
  copilotTransportLog ??= createHandlerLogger("copilot-transport")
  copilotTransportLog.warn(
    `Socket closed before response headers: endpoint=${endpoint} code=${knownCode ? code : "unknown"} elapsed_ms=${elapsedMs}`,
  )
}

/** Error codes of a request that never reached the server: refused, no
 *  route or DNS answer, or a TLS handshake that failed. */
const CONNECT_FAILURE_CODES = new Set([
  "ECONNREFUSED",
  "ConnectionRefused",
  "FailedToOpenSocket",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_NONAME",
  "ENETUNREACH",
  "ENETDOWN",
  "EHOSTUNREACH",
  "EHOSTDOWN",
])
const TLS_FAILURE_CODE = /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_/

/** Error codes of a connection that broke after the request went out. */
const LOST_CODES = new Set([
  "ECONNRESET",
  "ConnectionClosed",
  "EPIPE",
  "ETIMEDOUT",
])

/**
 * How a `fetch` that threw failed: `"connect"` when the request never left
 * (refused, DNS, TLS), so sending it again is safe; `"lost"` when the
 * connection broke or timed out after it was sent, so the server may have
 * acted on it; `null` for anything else (an abort, a bug).
 */
export function transportFailure(error: unknown): "connect" | "lost" | null {
  if (!(error instanceof Error)) return null
  if (error.name === "TimeoutError") return "lost"
  const code =
    "code" in error && typeof error.code === "string" ? error.code : ""
  if (CONNECT_FAILURE_CODES.has(code) || TLS_FAILURE_CODE.test(code)) {
    return "connect"
  }
  if (
    LOST_CODES.has(code)
    || error.message.includes("socket connection was closed unexpectedly")
  ) {
    return "lost"
  }
  return null
}

/**
 * Send a request to a first-party host. The credential is selected from the
 * destination host — the caller passes only a URL (plus, for the sign-in flow,
 * an optional `githubToken` value). Returns the raw `Response` so callers keep
 * full control of streaming, status handling, and error mapping.
 */
export async function sendRequest(
  url: string,
  init: SendRequestInit = {},
): Promise<Response> {
  const merged = new Headers(init.headers)
  attachHostAuth(url, merged, init)
  const startedAt = performance.now()
  try {
    return await dispatch(url, merged, init)
  } catch (error) {
    if (!init.signal?.aborted) {
      try {
        logCopilotSocketFailure(
          url,
          error,
          Math.round(performance.now() - startedAt),
        )
      } catch {
        // A logging failure must never replace the original transport error.
      }
    }
    throw error
  }
}

/**
 * Send a request to a config-selected passthrough provider. The credential is
 * the provider's own (host + key + scheme travel together in `providerConfig`),
 * so there is no host-inference here — the `/:provider/*` route already resolved
 * which provider this is.
 */
export async function sendProviderRequest(
  providerConfig: ResolvedProviderConfig,
  url: string,
  init: SendRequestInit = {},
): Promise<Response> {
  const merged = new Headers(init.headers)
  attachProviderAuth(providerConfig, merged)
  return dispatch(url, merged, init)
}

/**
 * Convenience for the auth/discovery shape: a bounded (or unbounded) read, an
 * `ok` check that throws `HTTPError`, and a JSON parse. Callers with bespoke
 * non-OK handling (strict auth-fatal, 200-with-error bodies) use `sendRequest`.
 */
export async function sendRequestJson<T>(
  url: string,
  init: SendRequestInit & { errorMessage: string },
): Promise<T> {
  const { errorMessage, ...rest } = init
  const response = await sendRequest(url, rest)
  if (!response.ok) throw new HTTPError(errorMessage, response)
  return (await response.json()) as T
}
