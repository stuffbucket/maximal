/**
 * /settings/api/api-keys — CRUD coverage.
 *
 * Uses the REAL `~/lib/config/config`, which the global preload
 * (tests/test-setup.ts) has already redirected to a throwaway
 * MAXIMAL_CONFIG_DIR temp dir — so `getConfig()`/`writeConfig()` round-trip
 * through a temp `config.json`, never the developer's real config. We do
 * NOT `mock.module("~/lib/config/config", …)` here: Bun shares module mocks across
 * the whole `bun test` process and never resets them between files, so an
 * unrestored config stub leaks a fake getConfig/writeConfig FORWARD into
 * sibling files (it broke tests/claude-code-cli-enable-persist.test.ts on
 * CI). The route is mounted on a bare Hono app (no outer auth middleware)
 * so we exercise the handler contract directly.
 */

import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import {
  applyProxyBaseUrl,
  readClaudeCodeSettings,
} from "~/apps/claude-code/config"
import { applyCodexProvider } from "~/apps/codex/provider"
import { setCodexRoutingIntent } from "~/apps/codex/reconcile"
import { getConfig, writeConfig, type AppConfig } from "~/lib/config/config"
import * as pluginRuntime from "~/lib/plugins/runtime"
import { apiKeysRoutes } from "~/routes/settings/api-keys"

const CLAUDE_CONFIG_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "api-keys-route-claude-"),
)
const CLAUDE_SETTINGS = path.join(CLAUDE_CONFIG_DIR, "settings.json")
const CODEX_CONFIG_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "api-keys-route-codex-"),
)
const CODEX_CONFIG = path.join(CODEX_CONFIG_DIR, "config.toml")
const savedClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR
const savedCodexHome = process.env.CODEX_HOME

const testKey = (id: string, label: string) => ({
  id,
  label,
  key: `${id}-secret-key-123`,
  enabled: true,
  created_at: "2026-01-01T00:00:00.000Z",
})

function buildApp() {
  const app = new Hono()
  app.route("/api-keys", apiKeysRoutes)
  return app
}

beforeEach(() => {
  process.env.CLAUDE_CONFIG_DIR = CLAUDE_CONFIG_DIR
  process.env.CODEX_HOME = CODEX_CONFIG_DIR
  fs.rmSync(CLAUDE_SETTINGS, { force: true })
  fs.rmSync(CODEX_CONFIG, { force: true })
  writeConfig({})
})

afterAll(() => {
  // Leave a clean slate so later files in the shared worker start empty.
  writeConfig({})
  if (savedClaudeConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = savedClaudeConfigDir
  }
  if (savedCodexHome === undefined) delete process.env.CODEX_HOME
  else process.env.CODEX_HOME = savedCodexHome
  fs.rmSync(CLAUDE_CONFIG_DIR, { recursive: true, force: true })
  fs.rmSync(CODEX_CONFIG_DIR, { recursive: true, force: true })
})

function seedCodexRouting(config: AppConfig): void {
  writeConfig(config)
  applyCodexProvider({ execPath: "/old/maximal" })
  setCodexRoutingIntent(true)
}

function expectCodexHelperRefreshed(): void {
  const content = fs.readFileSync(CODEX_CONFIG, "utf8")
  expect(content).toContain(`command = ${JSON.stringify(process.execPath)}`)
  expect(content).not.toContain('command = "/old/maximal"')
}

describe("/api-keys GET /", () => {
  test("empty config → enforcing=false, no entries", async () => {
    const res = await buildApp().request("/api-keys")
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      entries: Array<unknown>
      enforcing: boolean
    }
    expect(body.entries).toEqual([])
    expect(body.enforcing).toBe(false)
  })

  test("enforce flag drives the enforcing field", async () => {
    writeConfig({ auth: { enforce: true } })
    const res = await buildApp().request("/api-keys")
    const body = (await res.json()) as { enforcing: boolean }
    expect(body.enforcing).toBe(true)
  })

  test("only-disabled entries → enforcing=false", async () => {
    writeConfig({
      auth: {
        apiKeyEntries: [
          {
            id: "a",
            label: "off",
            key: "abcdefgh",
            enabled: false,
            created_at: "2025-01-01T00:00:00Z",
          },
        ],
      },
    })
    const res = await buildApp().request("/api-keys")
    const body = (await res.json()) as { enforcing: boolean }
    expect(body.enforcing).toBe(false)
  })
})

describe("/api-keys PATCH /enforce", () => {
  test("re-syncs client entries, so a keyless Maximal entry follows the switch", async () => {
    const sync = spyOn(pluginRuntime, "syncPluginClients")
    try {
      const response = await buildApp().request("/api-keys/enforce", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enforce: true }),
      })
      expect(response.status).toBe(200)
      expect(getConfig().auth?.enforce).toBe(true)
      expect(sync).toHaveBeenCalledTimes(1)
    } finally {
      sync.mockRestore()
    }
  })
})

describe("/api-keys POST /", () => {
  test("auto-generates a key when none supplied; prefix mxl_; charset CLI-safe", async () => {
    const res = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "Claude Code" }),
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { key: string; label: string }
    expect(body.label).toBe("Claude Code")
    expect(body.key.startsWith("mxl_")).toBe(true)
    expect(/^mxl_[\w-]+$/.test(body.key)).toBe(true)
    expect(getConfig().auth?.apiKeyEntries?.length).toBe(1)
    expect(fs.existsSync(CLAUDE_SETTINGS)).toBe(false)
  })

  test("refreshes an enabled Claude Code helper when a matching key is created", async () => {
    writeConfig({
      auth: { apiKeys: ["fallback-key"] },
      apps: { claudeCode: { enabled: true } },
    })
    applyProxyBaseUrl()

    const res = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "Claude Code", key: "specific-key" }),
    })

    expect(res.status).toBe(201)
    expect(readClaudeCodeSettings(CLAUDE_SETTINGS).apiKeyHelper).toBe(
      "echo 'specific-key'",
    )
  })

  test("accepts the literal '*' wildcard", async () => {
    const res = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "Permit all", key: "*" }),
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as { key: string }
    expect(body.key).toBe("*")
  })

  test("rejects keys containing shell-unsafe characters (e.g. $, !, space)", async () => {
    for (const bad of ["has space", "dollar$ign", "semi;colon", "back`tick"]) {
      const res = await buildApp().request("/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: "x", key: bad }),
      })
      expect(res.status).toBe(400)
    }
  })

  test("rejects too-short keys (< 8 chars)", async () => {
    const res = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "x", key: "abc" }),
    })
    expect(res.status).toBe(400)
  })

  test("rejects empty label", async () => {
    const res = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "" }),
    })
    expect(res.status).toBe(400)
  })

  test("duplicate key → 409", async () => {
    const app = buildApp()
    await app.request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "first", key: "duplicate-key-12345" }),
    })
    const res = await app.request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "second", key: "duplicate-key-12345" }),
    })
    expect(res.status).toBe(409)
  })

  test("defaults enabled=true when omitted", async () => {
    const res = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "x" }),
    })
    const body = (await res.json()) as { enabled: boolean }
    expect(body.enabled).toBe(true)
  })
})

describe("/api-keys PATCH /:id", () => {
  test("toggles enabled without re-supplying the key", async () => {
    const app = buildApp()
    const created = (await (
      await app.request("/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: "x" }),
      })
    ).json()) as { id: string; enabled: boolean }

    const res = await app.request(`/api-keys/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as { enabled: boolean }
    expect(updated.enabled).toBe(false)
  })

  test("refreshes an enabled Claude Code helper when its key rotates", async () => {
    const entry = {
      id: "claude-code",
      label: "Claude Code",
      key: "original-key",
      enabled: true,
      created_at: "2026-01-01T00:00:00.000Z",
    }
    writeConfig({
      auth: { apiKeyEntries: [entry] },
      apps: { claudeCode: { enabled: true } },
    })
    applyProxyBaseUrl()
    expect(readClaudeCodeSettings(CLAUDE_SETTINGS).apiKeyHelper).toBe(
      "echo 'original-key'",
    )

    const res = await buildApp().request(`/api-keys/${entry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "rotated-key" }),
    })

    expect(res.status).toBe(200)
    expect(readClaudeCodeSettings(CLAUDE_SETTINGS).apiKeyHelper).toBe(
      "echo 'rotated-key'",
    )
  })

  test("404 when id is unknown", async () => {
    const res = await buildApp().request("/api-keys/does-not-exist", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    })
    expect(res.status).toBe(404)
  })

  test("rejects an updated key that collides with another entry", async () => {
    const app = buildApp()
    const a = (await (
      await app.request("/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: "a", key: "first-key-aaaa" }),
      })
    ).json()) as { id: string }
    await app.request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "b", key: "second-key-bbbb" }),
    })
    const res = await app.request(`/api-keys/${a.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "second-key-bbbb" }),
    })
    expect(res.status).toBe(409)
  })
})

describe("Codex API key helper refresh", () => {
  const entry = {
    id: "codex-key",
    label: "codex",
    key: "original-key",
    enabled: true,
    created_at: "2026-01-01T00:00:00.000Z",
  }

  test("create refreshes owned helper metadata", async () => {
    seedCodexRouting({})

    const response = await buildApp().request("/api-keys", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ label: "created", key: "created-key" }),
    })

    expect(response.status).toBe(201)
    expectCodexHelperRefreshed()
  })

  test("update refreshes owned helper metadata", async () => {
    seedCodexRouting({ auth: { apiKeyEntries: [entry] } })

    const response = await buildApp().request(`/api-keys/${entry.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key: "rotated-key" }),
    })

    expect(response.status).toBe(200)
    expectCodexHelperRefreshed()
  })

  test("delete refreshes owned helper metadata", async () => {
    seedCodexRouting({ auth: { apiKeyEntries: [entry] } })

    const response = await buildApp().request(`/api-keys/${entry.id}`, {
      method: "DELETE",
    })

    expect(response.status).toBe(204)
    expectCodexHelperRefreshed()
  })
})

describe("/api-keys DELETE /:id", () => {
  test("removes the entry and returns 204", async () => {
    const app = buildApp()
    const created = (await (
      await app.request("/api-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label: "x" }),
      })
    ).json()) as { id: string }
    const res = await app.request(`/api-keys/${created.id}`, {
      method: "DELETE",
    })
    expect(res.status).toBe(204)
    expect(getConfig().auth?.apiKeyEntries ?? []).toEqual([])
  })

  test("refreshes an enabled Claude Code helper after deleting its key", async () => {
    const selected = {
      id: "claude-code",
      label: "Claude Code",
      key: "selected-key",
      enabled: true,
      created_at: "2026-01-01T00:00:00.000Z",
    }
    const fallback = {
      id: "fallback",
      label: "Fallback",
      key: "fallback-key",
      enabled: true,
      created_at: "2026-01-01T00:00:00.000Z",
    }
    writeConfig({
      auth: { apiKeyEntries: [selected, fallback] },
      apps: { claudeCode: { enabled: true } },
    })
    applyProxyBaseUrl()

    const res = await buildApp().request(`/api-keys/${selected.id}`, {
      method: "DELETE",
    })

    expect(res.status).toBe(204)
    expect(readClaudeCodeSettings(CLAUDE_SETTINGS).apiKeyHelper).toBe(
      "echo 'fallback-key'",
    )
  })

  test("drops the deleted connection's App Permissions, and only those", async () => {
    writeConfig({
      auth: {
        apiKeyEntries: [testKey("k-ci", "CI runner"), testKey("k-dev", "Dev")],
      },
      plugins: {
        alpha: {
          enabled: true,
          clients: ["claude-code"],
          access: {
            "app:claude-code": "ask",
            "connection:k-ci": "block",
            "connection:k-dev": "ask",
          },
        },
        beta: { enabled: true },
      },
    })

    const res = await buildApp().request("/api-keys/k-ci", { method: "DELETE" })

    expect(res.status).toBe(204)
    expect(getConfig().plugins?.alpha).toEqual({
      enabled: true,
      clients: ["claude-code"],
      access: { "app:claude-code": "ask", "connection:k-dev": "ask" },
    })
    expect(getConfig().plugins?.beta).toEqual({ enabled: true })
  })

  test("404 when id is unknown", async () => {
    const res = await buildApp().request("/api-keys/nope", { method: "DELETE" })
    expect(res.status).toBe(404)
  })
})
