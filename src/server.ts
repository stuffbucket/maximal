import consola from "consola"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger } from "hono/logger"

import { rejectUntrustedOrigin } from "./lib/auth/origin"
import {
  createAuthMiddleware,
  requireGithubAuth,
} from "./lib/auth/request-auth"
import { traceIdMiddleware } from "./lib/http/trace"
import { staleRefreshMiddleware } from "./lib/models/refresh-models"
import { cacheModels } from "./lib/platform/utils"
import { onPluginsStopping } from "./lib/plugins/runtime"
import {
  buildHealth,
  HEALTH_CONTENT_TYPE,
  healthHttpStatus,
  readiness,
} from "./lib/runtime-state/health"
import { getModelsLoadedAtMs } from "./lib/runtime-state/state"
import { buildStatus } from "./lib/runtime-state/status"
import { trackInFlight } from "./lib/token-usage/in-flight"
import { BUILD_VERSION } from "./lib/update/build-info"
import { completionRoutes } from "./routes/chat-completions/route"
import { debugRoutes } from "./routes/debug/route"
import { decisionsRoutes } from "./routes/decisions/route"
import { embeddingRoutes } from "./routes/embeddings/route"
import { figjamRoutes } from "./routes/figjam/route"
import { imagesRoutes } from "./routes/images/route"
import { internalRoutes } from "./routes/internal/route"
import { messageRoutes } from "./routes/messages/route"
import { modelRoutes } from "./routes/models/route"
import { pluginMcpRoutes } from "./routes/plugins/mcp"
import { providerMessageRoutes } from "./routes/provider/messages/route"
import { providerModelRoutes } from "./routes/provider/models/route"
import { responsesRoutes } from "./routes/responses/route"
import { settingsApiRoutes } from "./routes/settings/api"
import { setupStatusRoute } from "./routes/setup-status"
import { systemOneRoutes } from "./routes/systemone/route"
import { tokenUsageRoute } from "./routes/token-usage/route"
import { uiRoutes } from "./routes/ui/route"
import { usageRoute } from "./routes/usage/route"

export const server = new Hono()

/** Captured at module load — anchors the `/status` uptime to "when the
 *  server module first ran," which is what callers mean by "how long has
 *  Maximal been up." */
const SERVER_START_MS = Date.now()

/** Legacy surface paths → canonical /ui/* pages. Kept so existing links
 *  (Claude config, boot banner, bookmarks, the Tauri shell pre-upgrade)
 *  keep working. One table drives both the routes and their auth
 *  exemption, so a redirect can never be registered but left gated. */
const LEGACY_REDIRECTS: Record<string, string> = {
  "/usage-viewer": "/ui/dashboard/",
  "/usage-viewer/": "/ui/dashboard/",
  "/settings": "/ui/settings/",
  "/settings/": "/ui/settings/",
}

server.use(traceIdMiddleware)
// Stamp the proxy build version on every response so downstream clients
// can read which Maximal build served their request without hitting a
// separate endpoint. Global (right after trace) means it lands on
// completion responses, /status, /settings/api/*, redirects, and errors
// alike. Value is a static build constant — no per-request cost, no
// secrets. Set before next() so it applies to c.res on the way out.
server.use(async (c, next) => {
  c.header("x-maximal-version", BUILD_VERSION)
  await next()
})
server.use(logger())
server.use(cors())
// `cors()` lets any page script the proxy, and with `auth.enforce` off the
// settings API needs no key — so a page the user visits could rewrite plugin
// settings (e.g. point a connector at its own host and collect its tokens).
// Browser requests to the settings API must come from Maximal's own UI;
// requests with no `Origin` (CLI, Tauri shell calls) are unaffected.
server.use("/settings/api/*", rejectUntrustedOrigin)
server.use(
  "*",
  createAuthMiddleware({
    allowUnauthenticatedPaths: [
      "/",
      "/status",
      "/healthz",
      "/readyz",
      "/health",
      ...Object.keys(LEGACY_REDIRECTS),
      "/_debug/state",
      "/setup-status",
    ],
    // /ui/* serves the settings + dashboard UI shells and their assets.
    // /settings/api/* are data endpoints — gated by requireAuthPrefixes.
    // /mcp/* (plugin MCP endpoints) applies these same rules in its own route.
    // /figjam/* is the FigJam panel's discovery and socket; the handlers
    // enforce loopback, browser Origin and the staged panel's per-process relay
    // key themselves (the socket always needs it). The panel's own pairing
    // token then authenticates it to the bridge.
    allowUnauthenticatedPrefixes: ["/ui", "/mcp", "/figjam"],
    requireAuthPrefixes: ["/settings/api"],
    // The dashboard at /ui/dashboard fetches these endpoints from the
    // same machine. Trusting loopback lets us drop the client-side API
    // key UI (and its clear-text storage) without exposing the same
    // endpoints to remote callers, who still need a valid API key.
    loopbackOnlyPaths: [
      "/usage",
      "/token-usage",
      "/token-usage/events",
      "/token-usage/sessions",
      // Shutdown endpoint is loopback-gated. The route handler itself
      // *also* enforces loopback (a remote caller with a valid API key
      // must NOT be able to evict the running instance), but listing
      // it here means we skip the auth dance for the local caller.
      "/_internal/shutdown",
      // Re-read config.json after the CLI changed it. Loopback-gated in the
      // handler too.
      "/_internal/reload",
    ],
  }),
)

// L1a model-cache lazy refresh. Runs after auth so unauthenticated
// probes ("/", "/usage-viewer") don't count as activity. Fire-and-
// forget; the triggering request continues with the slightly stale
// cache.
server.use(
  "*",
  staleRefreshMiddleware({
    getLoadedAtMs: getModelsLoadedAtMs,
    refresh: cacheModels,
    onError: (err) =>
      consola.warn(
        "Background models refresh failed; keeping stale cache",
        err,
      ),
  }),
)

server.get("/", (c) => c.text("Server running"))

// Identity + liveness probe. Unauthenticated and loopback-friendly so a
// local caller (the Claude Code shim, a health check, a script) can ask
// "is the thing on :4141 actually Maximal, is it up, and is it ready to
// serve?" without an API key. The `service: "maximal"` field is the
// unambiguous identity marker the shim keys off; `subsystems` namespaces
// per-part health so new subsystems slot in without reshaping the
// contract. Safe-for-unauth only (booleans/tiers/counts, no secrets);
// see src/lib/runtime-state/status.ts. Cheap: in-memory state, no upstream calls.
server.get("/status", (c) => c.json(buildStatus(SERVER_START_MS)))

// Standard health endpoints for generic tooling, from the same snapshot as
// /status (which keeps its own shape for the shim). See
// src/lib/runtime-state/health.ts.
server.get("/healthz", (c) => {
  c.header("Cache-Control", "no-store")
  return c.text("ok")
})
server.get("/readyz", (c) => {
  c.header("Cache-Control", "no-store")
  const ready = readiness(buildStatus(SERVER_START_MS))
  return ready.ready ? c.text("ok") : c.text(`not ready: ${ready.reason}`, 503)
})
server.get("/health", (c) => {
  const health = buildHealth(buildStatus(SERVER_START_MS))
  return c.body(JSON.stringify(health), healthHttpStatus(health.status), {
    "Content-Type": HEALTH_CONTENT_TYPE,
    "Cache-Control": "no-store",
  })
})
// The query string carries over (the dashboard reads `?endpoint=…`).
for (const [from, to] of Object.entries(LEGACY_REDIRECTS)) {
  server.get(from, (c) => c.redirect(`${to}${new URL(c.req.url).search}`, 301))
}

server.route("/_debug", debugRoutes)
server.route("/_internal", internalRoutes)
server.route("/setup-status", setupStatusRoute)
// `/settings/api/*` requires API-key auth (covers the new auth endpoints too).
server.route("/settings/api", settingsApiRoutes)
// `/ui/*` serves the settings + dashboard UI (embedded in prod, from
// shell/dist in dev). See src/routes/ui/route.ts.
server.route("/ui", uiRoutes)
// `/mcp` aggregates every enabled connector; `/mcp/<plugin id>` serves one.
// Both use MCP Streamable HTTP, authenticate themselves (the main-port rules,
// loopback only), and need no GitHub token.
server.route("/mcp", pluginMcpRoutes.app)
// Close MCP sessions deterministically when the plugins stop.
onPluginsStopping(() => pluginMcpRoutes.closeAll())
// `/figjam/bridge.json` tells the FigJam panel whether its bridge is up;
// `/figjam/plugin` relays the panel's WebSocket to it (lib/figjam/relay.ts, wired into the
// listener in run-server.ts). Loopback only.
server.route("/figjam", figjamRoutes)

// Gate every upstream-touching route on the presence of a GitHub token.
// When the sidecar boots without one, the HTTP server still listens (so
// the Tauri shell can load Settings and trigger auth on demand) but the
// proxy endpoints refuse instead of crashing or firing the device-code
// flow. These answer `401 not_authenticated`, or `503 copilot_unreachable`
// at once while a saved sign-in waits for Copilot; the inference routes
// (messages, chat completions, responses) and the images, decisions and
// SystemOne pass-through routes gate themselves (`awaitCopilotAccess`, which
// holds such a request), so the refusal reaches their error handler and is
// answered in the client's format.
// `/x/*` also matches `/x` in Hono, so each path is mounted once.
for (const path of [
  "/models",
  "/embeddings",
  "/usage",
  "/v1/models",
  "/v1/embeddings",
  "/:provider/v1/models",
]) {
  server.use(`${path}/*`, requireGithubAuth)
}

// Track the requests that stream a model response, so the live view can tell
// which sessions are mid-stream. After auth; /models, /embeddings and the UI
// routes are deliberately left out.
// `/x/*` also matches `/x` in Hono, so each path is mounted once.
for (const path of [
  "/chat/completions",
  "/responses",
  "/v1/chat/completions",
  "/v1/responses",
  "/v1/messages",
  "/:provider/v1/messages",
]) {
  server.use(`${path}/*`, trackInFlight)
}

server.route("/chat/completions", completionRoutes)
server.route("/models", modelRoutes)
server.route("/embeddings", embeddingRoutes)
server.route("/usage", usageRoute)
server.route("/token-usage", tokenUsageRoute)
server.route("/responses", responsesRoutes)
server.route("/images", imagesRoutes)
server.route("/decisions", decisionsRoutes)
server.route("/systemone", systemOneRoutes)

// Compatibility with tools that expect v1/ prefix
server.route("/v1/chat/completions", completionRoutes)
server.route("/v1/models", modelRoutes)
server.route("/v1/embeddings", embeddingRoutes)
server.route("/v1/responses", responsesRoutes)
server.route("/v1/images", imagesRoutes)
server.route("/v1/decisions", decisionsRoutes)
server.route("/v1/systemone", systemOneRoutes)

// Anthropic compatible endpoints
server.route("/v1/messages", messageRoutes)

// Provider scoped Anthropic-compatible endpoints
server.route("/:provider/v1/messages", providerMessageRoutes)
server.route("/:provider/v1/models", providerModelRoutes)
