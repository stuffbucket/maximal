/**
 * `/settings/api/maximal-tools`: the App Permissions row of Maximal's own MCP
 * tools (`maximal_api`) through the real app with a real gateway. Allow by
 * default whatever the connectors say, Allow / Block only, per-caller
 * `list_changed`, and only Maximal's own UI may change it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import { getConfig, writeConfig } from "~/lib/config/config"
import { MaximalToolsView } from "~/lib/config/settings-types"
import { subscribePluginAccessChanges } from "~/lib/plugins/access-events"
import { server } from "~/server"

import {
  definePlugin,
  startTestGateway,
  type TestGateway,
} from "./helpers/plugins"

const alpha = definePlugin("alpha", () => undefined)

let plugins: TestGateway

beforeEach(async () => {
  plugins = await startTestGateway([alpha])
})

afterEach(async () => {
  await plugins.dispose()
})

const testKey = (id: string, label: string) => ({
  id,
  label,
  key: `${id}-secret-key-123`,
  enabled: true,
  created_at: "2026-01-01T00:00:00Z",
})

function patch(body: unknown, token?: string): Promise<Response> {
  return Promise.resolve(
    server.request("/settings/api/maximal-tools", {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    }),
  )
}

async function getOwn(): Promise<MaximalToolsView> {
  const response = await server.request("/settings/api/maximal-tools")
  expect(response.status).toBe(200)
  return MaximalToolsView.parse(await response.json())
}

function permissionsOf(view: MaximalToolsView): Record<string, string> {
  return Object.fromEntries(view.access.map((row) => [row.id, row.permission]))
}

describe("/settings/api/maximal-tools", () => {
  test("every app and connection starts at Allow, whatever the connectors say", async () => {
    writeConfig({
      ...getConfig(),
      auth: { apiKeyEntries: [testKey("k-ci", "CI runner")] },
      plugins: { alpha: { enabled: false, access: { "app:codex": "block" } } },
    })
    const view = await getOwn()
    expect(view.endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/maximal$/)
    expect(permissionsOf(view)).toEqual({
      "app:claude-code": "allow",
      "app:claude-desktop": "allow",
      "app:codex": "allow",
      "app:copilot-cli": "allow",
      "connection:k-ci": "allow",
    })
    expect(view.access.every((row) => row.standalone === undefined)).toBe(true)
  })

  test("PATCH merges Allow / Block, tells the changed callers' sessions, and refuses Ask", async () => {
    const changed: Array<[string, ReadonlyArray<string> | undefined]> = []
    const unsubscribe = subscribePluginAccessChanges((id, accessIds) =>
      changed.push([id, accessIds]),
    )
    try {
      const first = await patch({ access: { "app:codex": "block" } })
      expect(first.status).toBe(200)
      const second = await patch({ access: { "app:claude-code": "block" } })
      expect(
        permissionsOf(MaximalToolsView.parse(await second.json())),
      ).toMatchObject({
        "app:claude-code": "block",
        "app:codex": "block",
        "app:claude-desktop": "allow",
      })
      expect(getConfig().plugins?.maximal).toEqual({
        access: { "app:codex": "block", "app:claude-code": "block" },
      })
      expect(changed).toEqual([
        ["maximal", ["app:codex"]],
        ["maximal", ["app:claude-code"]],
      ])

      // The tools are read-only: there is nothing to Ask about.
      const ask = await patch({ access: { "app:codex": "ask" } })
      expect(ask.status).toBe(400)
      expect((await patch({ access: { "nobody:x": "allow" } })).status).toBe(
        400,
      )
      expect(changed).toHaveLength(2)
    } finally {
      unsubscribe()
    }
  })

  test("an app's or connection's API key can't change it", async () => {
    writeConfig({
      ...getConfig(),
      auth: { apiKeyEntries: [testKey("k-cc", "Claude Code")] },
    })
    const denied = await patch(
      { access: { "app:claude-code": "allow" } },
      "k-cc-secret-key-123",
    )
    expect(denied.status).toBe(403)
    expect(getConfig().plugins?.maximal).toBeUndefined()
  })
})
