# PRD: Auth, Middleware & Upstream Transport (Wire)

Every HTTP surface inherits the middleware stack, the client-auth
contract, and the upstream header-injection and error-mapping rules
described here.

## Scope

- The Hono middleware stack that wraps **every** request.
- How the proxy authenticates a **client** (API key) and which paths are
  exempt or loopback-restricted.
- How the proxy authenticates **itself to Copilot upstream** (GitHub
  token → Copilot bearer) and the full header set it injects.
- CORS, rate limiting, and the shared upstream error contract.

## Middleware stack

Registered globally in `src/server.ts`, in order:

| # | Middleware | Wire effect |
|---|---|---|
| 1 | `traceIdMiddleware` (`src/lib/http/trace.ts`) | Reads `x-trace-id` from the request, generates one if missing/invalid, and echoes `x-trace-id` on the response. Stored in request context for log correlation, with a copy of the client's headers: an upstream builder forwards one by name with `clientHeader(name)`, never the whole set. |
| 2 | version stamp (inline) | Sets `x-maximal-version: <BUILD_VERSION>` on every response, including redirects and errors. |
| 3 | `logger()` | Hono's default request logger (stdout). |
| 4 | `cors()` | Hono's default CORS — **permissive**: all origins, all methods, standard headers. No origin allowlist on the wire. |
| 5 | `createAuthMiddleware(...)` | Client API-key validation. See below. |
| 6 | `staleRefreshMiddleware(...)` | After auth, fire-and-forget background refresh of the model cache if stale. Never blocks or alters the triggering response. |

`requireGithubAuth` is **not** in the global stack — it is mounted only
on upstream-touching route groups. See *GitHub token gate* below.

## Client authentication

### Credential extraction

`extractRequestApiKey()` (`src/lib/auth/request-auth.ts`), in precedence
order:

1. `x-api-key` header (trimmed).
2. `Authorization: Bearer <token>` (scheme match is case-insensitive).
3. Query string `?key=<token>` — **only** on the `/settings/api/events`
   SSE endpoint (`SSE_EVENTS_PATH`; EventSource cannot set headers).

### Validation

`createAuthMiddleware()` decides each non-exempt request:

- A key equal to `state.shellApiKey` (the `MAXIMAL_SHELL_KEY` env var the
  desktop shell injects when it spawns the sidecar) is always allowed, so
  enabling enforcement cannot lock the user out of their own Settings UI.
- When key enforcement is **off** (`config.auth.enforce !== true`, the
  default for a fresh install), any/no key is accepted; a matching key is
  used only to attribute the request to a named client.
- When enforcement is **on**, `apiKeyAllowed()` requires an exact match
  against the configured keys (`getConfiguredApiKeys()`: legacy
  `auth.apiKeys` plus enabled `auth.apiKeyEntries`).
- `OPTIONS` preflight bypasses auth (`allowOptionsBypass`, default true).

### Path classes

Configured at the `createAuthMiddleware` call site in `src/server.ts`.
Exact-path entries match `c.req.path` literally; prefix entries match the
prefix itself or anything under `<prefix>/`.

| Class | Paths | Behavior |
|---|---|---|
| **Unauthenticated (exact)** | `/`, `/status`, `/healthz`, `/readyz`, `/health`, `/_debug/state`, `/setup-status`, and the legacy 301 redirects (`LEGACY_REDIRECTS` in `src/server.ts`: `/usage-viewer`, `/settings`, each with and without a trailing slash) | No key required. |
| **Unauthenticated prefix** | `/ui/*` | The settings + dashboard UI shells and their assets load without a key. |
| **Own-route auth** | `/mcp/*` | Skips the global middleware; the plugin MCP endpoint route authenticates itself with the same main-port rules. No GitHub token required. |
| **Require-auth prefix** | `/settings/api/*` | Data endpoints require a key (overrides any unauthenticated prefix). |
| **Loopback-exempt** | `/usage`, `/token-usage`, `/token-usage/events` | Auth is **skipped for loopback callers**; a remote caller still needs a valid key. |
| **Loopback-only** | `/_internal/shutdown`, `/_internal/reload` | Auth is skipped for loopback callers, and the handlers in `src/routes/internal/route.ts` reject any non-loopback caller with `404`, even one holding a valid key. |
| **Everything else** | completion, model, embeddings, images, decisions, SystemOne, provider routes, etc. | Normal client authentication. |

Loopback is determined by peer IP ∈ {`127.0.0.1`, `::1`,
`::ffff:127.0.0.1`} via `isLoopbackAddress()`. The rationale: the local
dashboard at `/ui/dashboard` fetches `/usage` and `/token-usage` from the
same machine, so trusting loopback lets us drop the client-side API-key UI
without exposing those endpoints to remote callers.

### Client failure responses

| Scenario | Status | Body / headers |
|---|---|---|
| Missing/invalid API key (enforce on) | `401` | `{ "error": { "message": "Unauthorized", "type": "authentication_error" } }` + `WWW-Authenticate: Bearer realm="copilot-api"` |
| No GitHub token, inference route (`/v1/messages`, `/:provider/v1/messages` and their `count_tokens`) | `503` | `{ "type": "error", "error": { "type": "api_error", "message": "Maximal isn't signed in to GitHub, … Settings → Account …" } }` + `x-should-retry: false` |
| No GitHub token, inference or pass-through route (`/chat/completions`, `/responses`, `/images/*`, `/decisions`, `/systemone`, with or without `/v1`) | `503` | `{ "error": { "message": "Maximal isn't signed in to GitHub, …", "type": "service_unavailable", "code": "maximal_not_signed_in" } }` + `x-should-retry: false` |
| A budget limit is spent (`/v1/messages`, `/chat/completions`, `/responses`, `/images/*`, `/decisions`, `/systemone`) | `402` | Anthropic wire: `{ "type": "error", "error": { "type": "billing_error", "message": "Maximal rule \"…\" blocked this request: it is used up (… used); the request needs about …. Resets <ISO> (in …). Raise or remove it in Maximal → Rules." } }` + `x-maximal-budget-limit-id`, `-scope`, `-limit`, `-used`, `-resets-at`. OpenAI wire: `{ "error": { "message": …, "type": "insufficient_quota", "code": "budget_exceeded", "metadata": { "limit_source", "scope", "limit_id", "limit_usd", "spend_usd", "limit_credits", "spend_credits", "resets_at", "remedy_hint", … } } }`. Both: `x-should-retry: false`, and `Retry-After` when the reset is within 24 h. A refusal caused only by calls in progress keeps the status but omits `x-should-retry` and sends `Retry-After: 5`. A token or request limit sends `x-maximal-budget-unit` (`total_tokens`, `input_tokens`, `output_tokens`, `nano_aiu` or `requests`) on the Anthropic wire, with `limit` and `used` in that unit, and on the OpenAI wire `error.metadata` has `unit`, `limit`, `spend` and `requested` instead of the dollar, credit and nano-AIU fields (a cost limit keeps those and adds `unit`). A rule that asks (`action: "ask"`) adds `x-maximal-budget-approval: pending|declined` on the Anthropic wire and `error.metadata.approval` (with a `remedy_hint` of "Allow more in the Maximal menu or Rules, then retry." while pending) on the OpenAI wire, and ends the message with "Approval was requested in Maximal: …" while pending. |
| No GitHub token, other gated route (`/usage`, `/models`, `/embeddings`, with or without `/v1`; `/:provider/v1/models`) | `401` | `{ "error": "not_authenticated", "hint": "Open Settings → Account to sign in, or run \`maximal auth\`." }` |
| Maximal can't reach Copilot (see *Held requests*), inference or pass-through route | `503`, after the hold | Anthropic wire: `{ "type": "error", "error": { "type": "api_error", "message": "Maximal is trying to reach GitHub Copilot, it will retry in the background." } }`. OpenAI wire: `{ "error": { "message": (same), "type": "service_unavailable", "code": "copilot_unreachable" } }`. Both: `retry-after: 15`, no `x-should-retry`. |
| A saved sign-in waiting for Copilot, other gated route (`/usage`, `/models`, `/embeddings`, …) | `503`, never held | `{ "error": "copilot_unreachable", "message": "Maximal is trying to reach GitHub Copilot, it will retry in the background." }` + `retry-after: 15`. `/usage` answers the same when its own GitHub read can't connect. |

## GitHub token gate (`requireGithubAuth`, `awaitCopilotAccess`)

Mounted by the inference route modules themselves (messages, provider
messages, chat completions, responses) and the pass-through route modules
(images, decisions, SystemOne) as `awaitCopilotAccess`, and in
`src/server.ts` on `/models(*)`, `/embeddings(*)`, `/usage(*)`, their `/v1`
forms and `/:provider/v1/models(*)` as `requireGithubAuth`.

Both ask `copilotAccess()` (`src/lib/auth/auth-controller.ts`), the one
classification of the sign-in:

- **signed out**: no GitHub token. That includes a sign-in GitHub's token
  endpoint rejected (401/403), whose token `markAuthDegraded()` dropped. Only
  the token endpoint can sign an account out: a mint that fails on the
  network, times out, or gets a 429 or 5xx is unreachable.
- **unreachable**: a saved sign-in whose boot, sign-in or adoption mint
  couldn't reach GitHub (`markCopilotUnreachable()`), retried every 15 s by the
  registry adoption watcher, whether or not its GitHub token is in memory (a
  device-code sign-in keeps it).
  The watcher ends it, and the state becomes **signed out**, when the active
  account is signed out or flagged `needsReauth` elsewhere (`maximal auth`):
  a flag at once, no active account after two reads in a row (an unreadable
  `accounts.json` reads as empty).
- **ready**: otherwise.

When the sidecar has **no** sign-in, the HTTP server still listens (so the
desktop shell can load Settings and trigger auth on demand), but every
upstream-touching endpoint refuses instead of crashing or firing the
device-code flow. The gate throws `NoUpstreamError`. On the inference and
pass-through routes it reaches the route's error handler
(`src/lib/errors/proxy-errors.ts`), which answers `503` in the client's
format with a sign-in instruction and `x-should-retry: false`: the person
sees what to do at once, and the client doesn't retry. A `401` would not do:
a client that gets its key from an `apiKeyHelper` (Claude Code, set up by
Maximal) re-runs the helper and retries a 401 for minutes before showing
anything. Elsewhere the error's own response is the `not_authenticated` 401
above, which the Dashboard reads on `/usage`.

While the sign-in is **unreachable**, `awaitCopilotAccess` holds the request
(below) and lets it through once the watcher's retry signs in; at the end of
the hold it throws `CopilotUnreachableError`. `requireGithubAuth` never holds:
it throws `CopilotUnreachableError` at once, whose own response is the typed
`503 copilot_unreachable` the Dashboard shows as "can't reach Copilot".

### Held requests

Maximal owns the retrying, so a client waits while Maximal retries instead of
retrying on top of it (`src/lib/auth/copilot-reachability.ts`):

- A request is held, before any byte of its response is sent, when the gate
  finds the sign-in unreachable, when it can't connect to Copilot (refused,
  DNS, TLS: it never left, so sending it again is safe), and when a Copilot
  `401`'s new mint can't reach GitHub. No SSE ping is sent while held: it
  would commit the response to `200`.
- It waits for the background retries (the refresh loop, nudged by
  `refreshCopilotTokenSoon()` to try within 15 s of its last attempt, and the
  registry adoption watcher), never polling: every held request shares one
  wake-up, which a mint or refresh that works, an auth transition, or a
  Copilot answer fires. It then goes ahead normally.
- One window per request: `COPILOT_HOLD_MS` = 35 s, under the 45 s after
  which Claude Code shows "Waiting for API response · check your network". At
  most `MAX_HELD_REQUESTS` (64) wait at once; more are answered at once. A
  client that disconnects ends its hold.
- **Circuit**: once a held request has waited the whole window, later
  requests are answered at once, without a hold, until a mint or refresh works
  or Copilot answers a request. Only the first request of an outage waits.
- The answer after the hold, or while the circuit is open, is `503` with
  `retry-after: 15` (about Maximal's next background attempt) and no
  `x-should-retry`, never a 401, 403 or 529. Claude Code retries it within its
  own retry budget, so an unattended session (`CLAUDE_CODE_RETRY_WATCHDOG`)
  rides an outage out and recovers by itself.

A connection that breaks after the request was sent (a reset, a timeout) is
not resent, since Copilot may already have billed it as a premium request:
`502 api_error` with the usual retry semantics. Once a stream has started, a
failure is an SSE `error` event of type `api_error` (never
`overloaded_error`, which Claude Code reads as Anthropic at capacity and
switches models on).

## Upstream authentication (proxy → Copilot)

### Token exchange

`src/lib/auth/token.ts`, `src/lib/auth/github-token-store.ts`:

- **GitHub token type** is inferred from its prefix (`inferTokenType()`):
  - `gho_*` (OAuth App) — used directly as the Copilot bearer; no
    exchange, no refresh loop.
  - `ghu_*` (GitHub App) — exchanged at `GET
    /copilot_internal/v2/token`, which returns
    `{ token, refresh_in, endpoints: { api } }`. The minted bearer is
    cached as `state.copilotToken` and refreshed by
    `runCopilotRefreshLoop()` 60 s before `refresh_in` elapses (polled in
    15 s wall-clock chunks so a wake from sleep is noticed promptly; 15 s
    retry on failure; a few consecutive auth-fatal refresh rejections are
    tolerated before the account is degraded).

### Credential attachment

Callers never build `Authorization` themselves. Every credentialed
outbound request goes through `src/lib/http/send-request.ts`, which maps
the destination host to its credential (Copilot host → Copilot bearer,
GitHub API host → GitHub token, `api.anthropic.com` → Anthropic key; the
config-selected `/:provider/*` passthrough supplies a resolved provider
config). An unrecognized host gets no credential. The ESLint rule
`credential-attachment-single-mechanism` in `eslint.config.js` enforces
this (see ADR-0001).

### Host discovery & migration

`copilotBaseUrl(state)` (`src/lib/config/api-config.ts`) resolves the
upstream origin in this precedence:

1. **Enterprise (GHES)** — `MAXIMAL_GITHUB_ENTERPRISE_URL` domain →
   `https://copilot-api.<domain>`.
2. **opencode OAuth app** → `https://api.githubcopilot.com`.
3. **Token-discovered** — `state.copilotApiUrl`, taken from the
   `endpoints.api` field of the `/copilot_internal/v2/token` response and
   validated/branded by `toCopilotHost()` (https-only). This **self-heals
   on token mint and refresh**, which is how the proxy follows a GitHub
   account that gets migrated to a different Copilot endpoint host.
4. **Account-type default** — `hostForAccountType(state.accountType)`.

### Injected upstream headers

Built by `copilotHeaders(state, requestId, vision)`
(`src/lib/config/api-config.ts`), plus `Authorization: Bearer
<copilotToken>` attached by `send-request.ts`. Two header families
depending on the OAuth app in use:

**GitHub Copilot (default, `githubCopilotHeaders()`):**

| Header | Value |
|---|---|
| `content-type` | `application/json` |
| `copilot-integration-id` | `vscode-chat` |
| `editor-device-id` | `<state.vsCodeDeviceId>` |
| `editor-version` | `vscode/<state.vsCodeVersion>` |
| `editor-plugin-version` | `copilot-chat/<COPILOT_VERSION>` |
| `user-agent` | `GitHubCopilotChat/<COPILOT_VERSION>` |
| `x-github-api-version` | `<API_VERSION>` |
| `x-request-id` | per-request UUID |
| `x-agent-task-id` | same UUID as `x-request-id` |
| `openai-intent` | `conversation-agent` (overridden per endpoint) |
| `x-interaction-type` | `conversation-agent` (overridden per endpoint) |
| `x-vscode-user-agent-library-version` | `electron-fetch` |
| `copilot-vision-request` | `true` — only when `vision === true` |
| `vscode-machineid` | `<state.macMachineId>` — optional |
| `vscode-sessionid` | `<state.vsCodeSessionId>` — optional |

`COPILOT_VERSION` and `API_VERSION` are pinned constants in
`api-config.ts` (see ADR-0016).

**opencode OAuth app:** `Content-Type: application/json`, `User-Agent:
opencode/<version>` (the inbound opencode UA when present),
`Openai-Intent: conversation-edits`, optional `x-session-affinity`,
`x-parent-session-id`, `Copilot-Vision-Request`.

### Per-endpoint header overrides

`/v1/messages`, `/chat/completions`, and `/responses` all build their
headers with `buildCopilotHeaders()` (`src/services/copilot/upstream-request.ts`),
which layers on top of the base set:

- `x-initiator: user|agent` from the per-shape rule in
  `src/services/copilot/agent-initiator.ts` (see below);
- `prepareInteractionHeaders()`: a subagent request forces
  `x-initiator: agent` and `x-interaction-type: conversation-subagent`; a
  session id becomes `x-interaction-id`;
- `prepareForCompact()`: a compaction request forces `x-initiator: agent`
  and, for a compact request, `x-interaction-type`/`openai-intent:
  conversation-other`.

The opencode OAuth app skips the interaction headers.

| Endpoint | Additional overrides |
|---|---|
| `/v1/messages` | `anthropic-version` (the client's, else `2023-06-01`); `anthropic-beta` (optional, honored families only); when `metadata.user_id` carries both a safety identifier and a session id, `prepareMessageProxyHeaders()` sets `x-interaction-type`/`openai-intent: messages-proxy`, a `vscode_claude_code/...` user-agent, a fresh `x-request-id`/`x-agent-task-id`, and drops `copilot-integration-id` (skipped for `claude-opus-4.8*` models) |
| `/chat/completions` | — |
| `/responses` | — |
| `/models` | `copilotModelsHeaders()`: `x-interaction-type: model-access`, `openai-intent: model-access`; `x-interaction-id` and `content-type` removed |
| `/embeddings` | base headers only |
| `/v1/images/generations`, `/v1/decisions`, `/v1/systemone` | base headers only |
| `/v1/images/edits` | base headers only; a multipart request drops `content-type` so `fetch` writes the multipart type with the boundary of the re-encoded form |

### Messages context-editing compatibility

Copilot's model catalog may omit `capabilities.supports.context_editing` even
when a model accepts one or more `context_management.edits` strategies. The
Messages transport therefore keeps three states separate:

- an explicit catalog value of `false` suppresses context management;
- an absent catalog value is unknown, so the original request is attempted;
- a missing rejection-cache entry means support is expected, so the original
  request is attempted;
- only a context-specific rejection is cached, in memory, by account, Copilot
  host, exact model ID, and normalized edit-set signature.

A successful request clears any entry for its scope. A `400` whose error body explicitly
names `context_management` records a rejection for the process lifetime and is
retried once without the field and without only its paired
`context-management-2025-06-27` beta token. Other beta tokens remain intact,
and unrelated errors are not retried. A new exact model ID naturally starts
without a rejection, and process restart clears the in-memory cache. Diagnostics
reports catalog-advertised support separately from current-catalog rejection
entries; neither layer claims that Maximal implements every advertised feature.

`x-initiator` is derived from the **last turn**, per request shape
(`messagesInitiator()`, `chatCompletionsInitiator()`,
`responsesInitiator()`): only a genuine user turn is `user` (for
Messages, a `user` message made solely of `tool_result` blocks counts as
`agent`). This prevents a long multi-turn conversation from being
misclassified as an agent call merely because earlier assistant turns
exist. The header feeds Copilot's billing, so it is a correctness surface.

## Rate limiting

### Client-side throttle

Optional, governed by `state.rateLimitSeconds` (`checkRateLimit()` in
`src/lib/http/rate-limit.ts`). When a request arrives inside the window,
the proxy either waits (`state.rateLimitWait`) or rejects:

```
429  { "message": "Rate limit exceeded" }
```

### Upstream rate-limit signal

Copilot returns `x-usage-ratelimit-session` and
`x-usage-ratelimit-weekly` headers, formatted as
`rem=<remaining>&rst=<reset-epoch>`. The proxy **parses and logs** these
on every upstream response (`logCopilotRateLimits()` in
`src/lib/errors/copilot-rate-limit.ts`); it does not surface them to the
client except when relaying a 429 (below).

Copilot also returns one `x-quota-snapshot-<id>` header per quota
(`premium_interactions`, …), formatted as a query string with `ent`,
`crUsed`, `rem`, `rst`, `ov` and `ovPerm`. `finishUpstreamResponse()`
records each as a provider quota window for budget periods
(`observeCopilotQuotaHeaders()` in `src/lib/budget/copilot-windows.ts`);
like the rate-limit headers, they are not surfaced to the client except
when relaying a 429.

## Upstream error contract

`finishUpstreamResponse()` (`src/services/copilot/upstream-request.ts`)
handles every non-OK upstream response. The body is parsed by
`parseCopilotErrorBody()` (`src/lib/errors/copilot-error-parser.ts`),
which extracts a human message from `obj.message` /
`obj.notification.message` / `obj.error.message` / `obj.error` /
`obj.error_description`, and a remediation URL from `documentation_url` /
`message_url` / `url` / `notification.url` / an embedded `github.com`
link. Every refusal is recorded with `setLastUpstreamRejection()` (a dismissable
Settings banner that the next success clears). `isAuthFatal()` true — any
`401`, or a `403` whose message/URL contains entitlement markers ("terms of
service", "not entitled", "license revoked", "subscription required",
"copilot/signup", …) — throws `CopilotRefusedError`; anything else throws
`HTTPError`.

The route then maps the error with `forwardError()` (OpenAI-shaped routes)
or `forwardAnthropicError()` (`/v1/messages`, its `count_tokens`, and the
provider-scoped messages route), both in `src/lib/errors/error.ts`:

| Class | Client status | `forwardError()` body | `forwardAnthropicError()` body | Side effect |
|---|---|---|---|---|
| **Copilot token refused** (`401`) | — | — | — | Not answered yet: `sendCopilotRequest()` mints a new Copilot token with the saved GitHub token (`renewCopilotToken()`: one mint shared by a burst of 401s, a 401 for a token a mint already replaced just resends, and a failed mint answers the 401s of the next 5 s) and resends the request once, to the Copilot host the mint names (an account can move between hosts, and the new token is valid only there). The resend's answer is the reply. A mint GitHub refuses (401/403) is **Signed-out**; a mint that can't reach GitHub (network, timeout, 429, 5xx) is **Copilot unreachable**. Logged with the refused token's age. |
| **Signed out** (`CopilotAuthFatalError`: the token endpoint rejected the saved GitHub token) | `503` + `x-should-retry: false` | `{ "error": { "message", "type": "auth_fatal", "remediation_url"? } }` | `api_error` envelope; remediation URL appended to the message | Raised where the mint failed: `markAuthDegraded()` stops the refresh loop, drops the live tokens, and flags the account `needsReauth` on disk. The saved credential is **retained**, so a restart retries it. |
| **Copilot refused** (`CopilotRefusedError`: a `401` on the resend with a fresh token, or a `403` whose message/URL names the account's entitlement) | `503` + `x-should-retry: false` | `{ "error": { "message": "GitHub Copilot refused the request even with a fresh token: …" (401) or "GitHub Copilot refused the request: …" (403), "type": "copilot_refused", "remediation_url"? } }` | `api_error` envelope; remediation URL appended to the message | Logged and recorded with `setLastUpstreamRejection()`. The sign-in is **kept**: only the token endpoint can reject it. |
| **Copilot unreachable** (`CopilotUnreachableError`: a hold ended without Copilot coming back, or the circuit is open) | `503` + `retry-after: 15`, no `x-should-retry` | `{ "error": { "message": "Maximal is trying to reach GitHub Copilot, it will retry in the background.", "type": "service_unavailable", "code": "copilot_unreachable" } }` | `api_error` envelope, same message | None: the sign-in is kept and nothing is flagged. |
| **Connection lost** (`CopilotConnectionLostError`: reset or timed out after sending) | `502` | `{ "error": { "message": "The connection to GitHub Copilot broke before it answered.", "type": "upstream_error", "code": "copilot_connection_lost" } }` | `api_error` envelope, same message | Not resent. |
| **HTTP error** | upstream status, except that `forwardAnthropicError()` turns transient `500`/`502`/`503`/`504` into `529 overloaded_error` and a 4xx (not 429) context overflow into a `400` with a `prompt is too long: …` message | `{ "error": { "message", "type": "error" } }` | `{ "type": "error", "error": { "type", "message" } }` | On `429` (and, for Anthropic routes, transient 5xx), `retry-after` and all `x-*` upstream headers are copied to the client response. Recognizable errors get advice text from `adviseUpstreamError()`: a `400 model_not_supported` for a catalog model whose `supported_endpoints` lacks the called endpoint names that endpoint and the catalog models that serve it; for any other model it lists the plan's picker models. Token **not** cleared. |
| **Timed out** (a bounded GitHub read hit its `AbortSignal.timeout`, below) | `forwardError()`: `504`; `forwardAnthropicError()` and the inference routes' `onError`: `500` (generic) | `{ "error": { "message": "GitHub didn't respond in time. Try again in a moment.", "type": "upstream_timeout" } }` | generic `api_error` envelope | — |
| **Generic** (any other exception, e.g. missing Copilot token) | `500` | `{ "error": { "message", "type": "error" } }` | `api_error` envelope | — |

## Timeouts

`src/lib/http/http-timeouts.ts`, applied via `AbortSignal.timeout()`:

- `COPILOT_TOKEN_TIMEOUT_MS = 30_000` — token mint + refresh.
- `GITHUB_API_TIMEOUT_MS = 15_000` — user lookup, device-code request.
- `DEVICE_POLL_TIMEOUT_MS = 15_000` — one device-code poll attempt.
- `COPILOT_HOLD_MS = 35_000` (`src/lib/auth/copilot-reachability.ts`) — the
  longest a request is held while Maximal can't reach Copilot.

Per-completion upstream fetches inherit Copilot's own latency; streaming
responses are held open for the duration of the stream.

## Acceptance

1. A request to `/v1/messages` with no `x-api-key` while
   `auth.enforce=true` → `401` `authentication_error` +
   `WWW-Authenticate`.
2. A request to an inference or pass-through endpoint while the sidecar
   has no GitHub token → `503` with `x-should-retry: false` and the
   sign-in message in the client's format; to any other upstream endpoint → `401`
   `not_authenticated` with the Settings hint. The server stays up.
2a. While a saved sign-in can't reach Copilot, a request to an inference or
   pass-through endpoint is held for at most 35 s, goes through if a
   background retry signs in meanwhile, and otherwise gets `503` with
   `retry-after: 15`, no `x-should-retry`, and "Maximal is trying to reach
   GitHub Copilot, it will retry in the background." in the client's format;
   later requests get that at once until Copilot is back. `/usage` answers
   `503 copilot_unreachable` at once, never `401 not_authenticated`.
3. A remote (non-loopback) `GET /usage` with a valid key succeeds; with
   no/invalid key → `401`. The same path from loopback succeeds without a
   key.
4. Every upstream Copilot call carries `Authorization: Bearer` and
   `editor-version`; every completion call carries an `x-initiator`
   consistent with the last turn; `copilot-integration-id: vscode-chat`
   is present except on messages-proxy requests.
5. An upstream `401` mints a new Copilot token and resends once; the
   account is kept when the mint works, and when Copilot refuses the
   resend too (`503 copilot_refused`). Only a mint GitHub refuses drops the
   live token, flags the account `needsReauth` (credential retained), and
   returns `503 auth_fatal` with `x-should-retry: false`; no reply about
   Copilot's credential is a `401` or `403`; an upstream `429` is relayed with
   `retry-after` and leaves the token intact.
6. A non-loopback `POST /_internal/shutdown` or `/_internal/reload`
   returns `404` even with a valid key.
