/**
 * `/settings/api/maximal-tools` — the App Permissions row of Maximal's own
 * MCP tools (`maximal_api`), shown first in Settings → Integrations →
 * Connectors. Wire contract: `src/lib/config/settings-types.ts` (Maximal's
 * own MCP tools).
 *
 *   GET    /   → MaximalToolsView
 *   PATCH  /   { access } → MaximalToolsView
 *
 * The row is `config.json` → `plugins.maximal.access`, looked up like a
 * connector's (`pluginAccessPermission`) but Allow without a choice. PATCH
 * merges `access`, brings client MCP entries in line (Block removes the
 * `maximal` entry from that app's own config) and tells the changed callers'
 * open `/mcp/maximal` and `/mcp` sessions that their tool list changed.
 * Only Maximal's own UI or an unkeyed caller may change it.
 */

import type { Context } from "hono"

import { Hono } from "hono"

import { MAXIMAL_MCP_ID } from "~/lib/api-reference/maximal-api"
import {
  MaximalToolsUpdateRequest,
  MaximalToolsView,
} from "~/lib/config/settings-types"
import { notifyPluginAccessChanged } from "~/lib/plugins/access-events"
import { getPluginGateway } from "~/lib/plugins/gateway"
import { notifyPluginsChanged, syncPluginClients } from "~/lib/plugins/runtime"
import { updatePluginEntry } from "~/lib/plugins/settings"
import { maximalToolsView } from "~/lib/plugins/view"

import { mayChangeAccess } from "./plugins"
import { respondValidated } from "./respond-validated"

const ERROR_TYPES = {
  400: "invalid_request_error",
  403: "forbidden",
  503: "unavailable",
} as const

function apiError(
  c: Context,
  status: keyof typeof ERROR_TYPES,
  message: string,
): Response {
  return c.json({ error: { message, type: ERROR_TYPES[status] } }, status)
}

export const maximalToolsRoutes = new Hono()

maximalToolsRoutes.get("/", (c) => {
  const gateway = getPluginGateway()
  if (!gateway) {
    return apiError(c, 503, "Plugins are not running.")
  }
  return respondValidated(
    c,
    { schema: MaximalToolsView, label: "maximal tools" },
    maximalToolsView(gateway),
  )
})

maximalToolsRoutes.patch("/", async (c) => {
  const gateway = getPluginGateway()
  if (!gateway) {
    return apiError(c, 503, "Plugins are not running.")
  }
  if (!mayChangeAccess(c)) {
    return apiError(
      c,
      403,
      "App Permissions can only be changed from Maximal's own Settings, not with an app's or connection's API key.",
    )
  }
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    return apiError(c, 400, "Body must be JSON.")
  }
  const parsed = MaximalToolsUpdateRequest.safeParse(body)
  if (!parsed.success) {
    return c.json(
      {
        error: {
          message: parsed.error.issues.map((issue) => issue.message).join("; "),
          type: ERROR_TYPES[400],
        },
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.map(String).join("."),
          message: issue.message,
        })),
      },
      400,
    )
  }
  const { access } = parsed.data
  updatePluginEntry(MAXIMAL_MCP_ID, { access })
  // Never throws: a client whose config can't be written is logged.
  syncPluginClients()
  notifyPluginAccessChanged(MAXIMAL_MCP_ID, Object.keys(access))
  notifyPluginsChanged()
  return respondValidated(
    c,
    { schema: MaximalToolsView, label: "maximal tools" },
    maximalToolsView(gateway),
  )
})
