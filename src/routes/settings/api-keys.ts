/**
 * /settings/api/api-keys — CRUD for the API-key registry that gates
 * the proxy's `x-api-key` / `Authorization: Bearer` middleware.
 *
 * Wire shape lives in `src/lib/config/settings-types.ts`. Persistence is via
 * `writeConfig()` in `src/lib/config/config.ts`, which writes atomically and
 * invalidates the in-memory cache so the next `getConfiguredApiKeys()`
 * (which the auth middleware calls per request) sees the change
 * immediately — no proxy restart required.
 *
 * Security notes:
 * - These routes are auth-gated by the parent middleware (see
 *   `server.ts` — `/settings/api` is NOT in `allowUnauthenticatedPaths`
 *   or `allowUnauthenticatedPrefixes`). So an attacker who can't
 *   already auth cannot enumerate keys.
 * - Returned bodies include the *full* key value. This is deliberate:
 *   show/hide lives in the UI, and there's no value in obscuring a
 *   secret over a channel the same caller already authenticated to.
 * - Key charset is restricted by `API_KEY_VALUE_PATTERN` so a hand-
 *   typed key can't carry shell-special characters into a user's
 *   CLI invocation.
 */

import { Hono } from "hono"
import { randomUUID } from "node:crypto"

import { refreshClaudeCodeApiKeyHelper } from "~/apps/claude-code/reconcile"
import { refreshClaudeDesktopApiKey } from "~/apps/claude-desktop/reconcile"
import { refreshCodexApiKeyHelper } from "~/apps/codex/reconcile"
import { refreshPiApiKeyHelper } from "~/apps/pi"
import { generateApiKey } from "~/lib/auth/api-key-helper"
import { getConfig, writeConfig } from "~/lib/config/config"
import { API_KEY_VALUE_PATTERN } from "~/lib/config/config-schema"
import {
  ApiKeyCreateRequest,
  ApiKeyEnforcementRequest,
  ApiKeyEntry,
  ApiKeysListResponse,
  ApiKeyUpdateRequest,
} from "~/lib/config/settings-types"
import { syncPluginClients } from "~/lib/plugins/runtime"
import { pruneConnectionAccess } from "~/lib/plugins/settings"
import { respondValidated } from "~/routes/settings/respond-validated"

export const apiKeysRoutes = new Hono()

function buildListResponse(): ApiKeysListResponse {
  const config = getConfig()
  const entries = config.auth?.apiKeyEntries ?? []
  const enforcing = config.auth?.enforce === true
  return { entries, enforcing }
}

apiKeysRoutes.get("/", (c) => {
  return respondValidated(
    c,
    { schema: ApiKeysListResponse, label: "API keys list" },
    buildListResponse(),
  )
})

apiKeysRoutes.post("/", async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = ApiKeyCreateRequest.safeParse(body)
  if (!parsed.success) {
    return c.json(
      {
        error: { message: "Invalid create payload", type: "validation_error" },
      },
      400,
    )
  }
  const key = (parsed.data.key ?? generateApiKey()).trim()
  if (!API_KEY_VALUE_PATTERN.test(key)) {
    return c.json(
      {
        error: {
          message:
            "Key must be 8–128 chars of letters, digits, underscore, or hyphen — or the literal '*' wildcard.",
          type: "validation_error",
        },
      },
      400,
    )
  }

  const config = getConfig()
  const existing = config.auth?.apiKeyEntries ?? []
  if (existing.some((e) => e.key === key)) {
    return c.json(
      { error: { message: "Key already exists", type: "conflict" } },
      409,
    )
  }

  const entry: ApiKeyEntry = {
    id: randomUUID(),
    label: parsed.data.label.trim(),
    key,
    enabled: parsed.data.enabled ?? true,
    created_at: new Date().toISOString(),
  }

  writeConfig({
    ...config,
    auth: {
      ...config.auth,
      apiKeyEntries: [...existing, entry],
    },
  })
  refreshClaudeCodeApiKeyHelper()
  refreshCodexApiKeyHelper()
  refreshClaudeDesktopApiKey()
  refreshPiApiKeyHelper()
  // Connector entries in Claude Code carry the Claude Code key too.
  syncPluginClients()

  c.status(201)
  return respondValidated(
    c,
    { schema: ApiKeyEntry, label: "API key creation" },
    entry,
  )
})

apiKeysRoutes.patch("/enforce", async (c) => {
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = ApiKeyEnforcementRequest.safeParse(body)
  if (!parsed.success) {
    return c.json(
      {
        error: {
          message: "Expected { enforce: boolean }",
          type: "validation_error",
        },
      },
      400,
    )
  }
  const config = getConfig()
  writeConfig({
    ...config,
    auth: { ...config.auth, enforce: parsed.data.enforce },
  })
  // Maximal's own MCP entry is registered without a key only while keys
  // aren't enforced, so client entries follow the switch.
  syncPluginClients()
  return respondValidated(
    c,
    { schema: ApiKeysListResponse, label: "API key enforcement" },
    buildListResponse(),
  )
})

apiKeysRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id")
  const body: unknown = await c.req.json().catch(() => null)
  const parsed = ApiKeyUpdateRequest.safeParse(body)
  if (!parsed.success) {
    return c.json(
      {
        error: { message: "Invalid update payload", type: "validation_error" },
      },
      400,
    )
  }

  const config = getConfig()
  const entries = config.auth?.apiKeyEntries ?? []
  const idx = entries.findIndex((e) => e.id === id)
  if (idx === -1) {
    return c.json(
      { error: { message: "API key not found", type: "not_found" } },
      404,
    )
  }
  const current = entries[idx]

  let nextKey = current.key
  if (parsed.data.key !== undefined) {
    const candidate = parsed.data.key.trim()
    if (!API_KEY_VALUE_PATTERN.test(candidate)) {
      return c.json(
        {
          error: {
            message:
              "Key must be 8–128 chars of letters, digits, underscore, or hyphen — or the literal '*' wildcard.",
            type: "validation_error",
          },
        },
        400,
      )
    }
    // Reject duplicates (other than self).
    if (entries.some((e, i) => i !== idx && e.key === candidate)) {
      return c.json(
        { error: { message: "Key already exists", type: "conflict" } },
        409,
      )
    }
    nextKey = candidate
  }

  const updated: ApiKeyEntry = {
    ...current,
    label: parsed.data.label?.trim() ?? current.label,
    key: nextKey,
    enabled: parsed.data.enabled ?? current.enabled,
  }

  const nextEntries = [...entries]
  nextEntries[idx] = updated

  writeConfig({
    ...config,
    auth: { ...config.auth, apiKeyEntries: nextEntries },
  })
  refreshClaudeCodeApiKeyHelper()
  refreshCodexApiKeyHelper()
  refreshClaudeDesktopApiKey()
  refreshPiApiKeyHelper()
  // Connector entries in Claude Code carry the Claude Code key too.
  syncPluginClients()

  return respondValidated(
    c,
    { schema: ApiKeyEntry, label: "API key update" },
    updated,
  )
})

apiKeysRoutes.delete("/:id", (c) => {
  const id = c.req.param("id")
  const config = getConfig()
  const entries = config.auth?.apiKeyEntries ?? []
  const next = entries.filter((e) => e.id !== id)
  if (next.length === entries.length) {
    return c.json(
      { error: { message: "API key not found", type: "not_found" } },
      404,
    )
  }
  // A deleted connection's App Permissions go with it (ids are never reused).
  const plugins = pruneConnectionAccess(config, id)
  writeConfig({
    ...config,
    auth: { ...config.auth, apiKeyEntries: next },
    ...(plugins ? { plugins } : {}),
  })
  refreshClaudeCodeApiKeyHelper()
  refreshCodexApiKeyHelper()
  refreshClaudeDesktopApiKey()
  refreshPiApiKeyHelper()
  // Connector entries in Claude Code carry the Claude Code key too.
  syncPluginClients()
  return c.body(null, 204)
})
