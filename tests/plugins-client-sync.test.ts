/**
 * Plugin client sync: which connector endpoints a client should have (on,
 * chosen for the client, integration on, not already set up by the user),
 * the one-time removal of entry names older versions recorded
 * (`apps.claudeCode.mcpServers`), uninstall, and the one-shot cleanup of the
 * retired broker's Claude Desktop entries.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { ClaudeDesktopManagedMcpServer } from "~/apps/claude-desktop/managed-mcp"

import {
  type ApiKeyEntry,
  type AppConfig,
  getConfig,
  writeConfig,
} from "~/lib/config/config"
import { pluginAccessIdForApiKey } from "~/lib/plugins/access"
import { createClaudeCodePluginClient } from "~/lib/plugins/clients/claude-code"
import { createClaudeDesktopPluginClient } from "~/lib/plugins/clients/claude-desktop"
import { removeLegacyClaudeDesktopEntries } from "~/lib/plugins/clients/claude-desktop-cleanup"
import { pluginClientDriver } from "~/lib/plugins/clients/drivers"
import {
  type PluginClientConfigurator,
  type PluginClientEntry,
  removePluginClientEntries,
  type StandaloneInstall,
  syncPluginClient,
} from "~/lib/plugins/clients/sync"

import {
  definePlugin,
  startTestGateway,
  type TestGateway,
} from "./helpers/plugins"

interface FakeClient extends PluginClientConfigurator {
  calls: Array<{ desired: Array<PluginClientEntry>; legacy: Array<string> }>
}

function fakeClient(
  options: {
    available?: boolean
    standalone?: Record<string, StandaloneInstall>
    fail?: boolean
  } = {},
): FakeClient {
  const calls: FakeClient["calls"] = []
  return {
    clientId: "claude-code",
    apiKeyLabel: "claude-code",
    calls,
    available: () => options.available ?? true,
    unavailableReason: () => ({ kind: "custom", reason: "off" }),
    standalone: (id) => options.standalone?.[id],
    apply(desired, legacy) {
      calls.push({ desired: [...desired], legacy: [...legacy] })
      if (options.fail) throw new Error("unreadable")
      return {
        written: desired.map((entry) => `maximal-${entry.id}`),
        removed: [],
      }
    },
  }
}

const noop = () => undefined
let plugins: TestGateway | undefined

afterEach(async () => {
  const current = plugins
  plugins = undefined
  await current?.dispose()
  writeConfig({})
})

const KEY_ENTRY = {
  id: "k1",
  label: "claude-code",
  key: "claude-code-key-1",
  enabled: true,
  created_at: "2026-01-01T00:00:00Z",
}

describe("plugin client drivers", () => {
  test("resolves only parent-owned driver ids", () => {
    expect(
      pluginClientDriver({
        clientId: "claude-code",
        driverId: "claude-code",
      })?.clientId,
    ).toBe("claude-code")
    expect(
      pluginClientDriver({
        clientId: "claude-desktop",
        driverId: "claude-desktop",
      })?.clientId,
    ).toBe("claude-desktop")
    expect(
      pluginClientDriver({
        clientId: "codex",
        driverId: "child-defined-driver",
      }),
    ).toBeUndefined()
  })
})

describe("Claude Code profile ownership", () => {
  beforeEach(async () => {
    plugins = await startTestGateway([])
  })

  test("a fresh profile leaves another instance's Claude Code servers intact", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "client-sync-profile-"))
    try {
      const file = path.join(dir, ".claude.json")
      const client = createClaudeCodePluginClient({
        configPath: () => file,
        settingsPath: () => path.join(dir, "settings.json"),
      })
      const original = JSON.stringify({
        mcpServers: {
          maximal: { type: "http", url: "http://127.0.0.1:4199/mcp/maximal" },
          "maximal-workiq": {
            type: "http",
            url: "http://127.0.0.1:4199/mcp/workiq",
          },
        },
      })
      fs.writeFileSync(file, original)
      writeConfig({})
      expect(syncPluginClient(client)).toBe(false)
      expect(fs.readFileSync(file, "utf8")).toBe(original)

      writeConfig({ apps: { claudeCode: { enabled: false } } })
      expect(syncPluginClient(client)).toBe(true)
      expect(JSON.parse(fs.readFileSync(file).toString("utf8"))).toEqual({
        mcpServers: {},
      })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("syncPluginClient", () => {
  beforeEach(async () => {
    plugins = await startTestGateway([
      definePlugin("alpha", noop),
      definePlugin("beta", noop),
      definePlugin("epsilon", noop),
      definePlugin("delta", noop, { kind: "extension" }),
    ])
  })

  test("wants each known connector that is on, chose the client, and isn't the user's own", () => {
    writeConfig({
      plugins: {
        alpha: { enabled: true, clients: ["claude-code"] },
        beta: { enabled: false, clients: ["claude-code"] },
        gamma: { enabled: true, clients: ["claude-code"] },
        // Not a connector: no MCP endpoint to register.
        delta: { enabled: true, clients: ["claude-code"] },
        // The user runs their own epsilon in the client.
        epsilon: { enabled: true, clients: ["claude-code"] },
      },
      auth: { apiKeyEntries: [KEY_ENTRY] },
    })
    const client = fakeClient({
      standalone: { epsilon: { name: "epsilon", source: "server" } },
    })

    expect(syncPluginClient(client)).toBe(true)

    expect(client.calls).toHaveLength(1)
    const [{ desired, legacy }] = client.calls
    expect(legacy).toEqual([])
    // Maximal's own endpoint always comes first, with the app's key.
    expect(desired).toHaveLength(2)
    expect(desired[0].id).toBe("maximal")
    expect(desired[0].apiKey).toBe("claude-code-key-1")
    expect(desired[0].url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/maximal$/)
    expect(desired[1].id).toBe("alpha")
    expect(desired[1].apiKey).toBe("claude-code-key-1")
    expect(desired[1].url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp\/alpha$/)
  })

  test("projects App Permissions: only Block removes the connector from the client", () => {
    writeConfig({
      plugins: {
        // Ask keeps the entry (Maximal asks at call time).
        alpha: { enabled: true, access: { "app:claude-code": "ask" } },
        // Block wins over the legacy list.
        beta: {
          enabled: true,
          clients: ["claude-code"],
          access: { "app:claude-code": "block" },
        },
        // A permission for another app leaves this app on its legacy default.
        epsilon: {
          enabled: true,
          clients: ["claude-code"],
          access: { "app:codex": "block" },
        },
      },
      auth: { apiKeyEntries: [KEY_ENTRY] },
    })
    const client = fakeClient()

    syncPluginClient(client)

    expect(client.calls[0].desired.map((entry) => entry.id)).toEqual([
      "maximal",
      "alpha",
      "epsilon",
    ])
  })

  test("entries carry the app's own key, never the default endpoint key, and one is provisioned when missing", () => {
    writeConfig({
      plugins: { alpha: { enabled: true, clients: ["claude-code"] } },
      auth: {
        // A generic connection key (also the default endpoint key) would
        // make the app indistinguishable from any other caller.
        apiKeyEntries: [
          {
            id: "k-default",
            label: "Default",
            key: "default-key-12345",
            enabled: true,
            created_at: "2026-01-01T00:00:00Z",
          },
        ],
        apiKeys: ["legacy-plain-key"],
      },
    })
    const client = fakeClient()

    syncPluginClient(client)

    const entries = getConfig().auth?.apiKeyEntries ?? []
    expect(entries).toHaveLength(2)
    const provisioned = entries.find((entry) => entry.id !== "k-default")
    expect(provisioned).toMatchObject({ label: "claude-code", enabled: true })
    const [{ desired }] = client.calls
    expect(desired.map((entry) => entry.id)).toEqual(["maximal", "alpha"])
    expect(desired[0].apiKey).toBe(provisioned?.key)
    expect(desired[1].apiKey).toBe(provisioned?.key)
    expect(desired[0].apiKey).not.toBe("default-key-12345")
    // The key the entry presents resolves to the app, not a connection.
    expect(pluginAccessIdForApiKey(provisioned as ApiKeyEntry)).toBe(
      "app:claude-code",
    )

    // Idempotent: the same key is reused and nothing else is provisioned.
    syncPluginClient(client)
    expect(getConfig().auth?.apiKeyEntries).toHaveLength(2)
    expect(client.calls[1].desired[0].apiKey).toBe(provisioned?.key)
  })

  test("a disabled app key is a revocation: no key is minted and the app gets no entries", () => {
    writeConfig({
      plugins: { alpha: { enabled: true, clients: ["claude-code"] } },
      auth: { apiKeyEntries: [{ ...KEY_ENTRY, enabled: false }] },
    })
    const client = fakeClient()

    syncPluginClient(client)
    syncPluginClient(client)

    // Never keyless either: an unkeyed caller is exempt from App Permissions.
    expect(client.calls.map((call) => call.desired)).toEqual([[], []])
    expect(getConfig().auth?.apiKeyEntries).toEqual([
      { ...KEY_ENTRY, enabled: false },
    ])
  })

  test("provisions no key when nothing is wanted", () => {
    writeConfig({
      plugins: {
        alpha: { enabled: true, access: { "app:claude-code": "block" } },
      },
    })
    syncPluginClient(fakeClient())
    expect(getConfig().auth?.apiKeyEntries ?? []).toEqual([])
  })

  test("wants Maximal's own endpoint with no connector on, minting no key for it", () => {
    writeConfig({})
    const client = fakeClient()

    syncPluginClient(client)

    const desired = client.calls[0]?.desired ?? []
    expect(desired.map((entry) => entry.id)).toEqual(["maximal"])
    expect(desired[0]?.url).toMatch(/\/mcp\/maximal$/)
    expect(desired[0]?.apiKey).toBeUndefined()
    expect(getConfig().auth?.apiKeyEntries ?? []).toEqual([])
  })

  test("omits Maximal's own endpoint when auth is enforced and the app has no key", () => {
    // A keyless entry would only be refused (401) while keys are enforced.
    writeConfig({ auth: { enforce: true } })
    const keyless = fakeClient()
    syncPluginClient(keyless)
    expect(keyless.calls[0]?.desired).toEqual([])
    expect(getConfig().auth?.apiKeyEntries ?? []).toEqual([])

    // With the app's key it is wanted, keyed, as before.
    writeConfig({ auth: { enforce: true, apiKeyEntries: [KEY_ENTRY] } })
    const keyed = fakeClient()
    syncPluginClient(keyed)
    const [own, ...rest] = keyed.calls[0]?.desired ?? []
    expect(rest).toEqual([])
    expect(own.id).toBe("maximal")
    expect(own.url).toMatch(/\/mcp\/maximal$/)
    expect(own.apiKey).toBe("claude-code-key-1")
  })

  test("removes a keyless Maximal entry from Claude Code once auth is enforced", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "client-sync-enforce-"))
    try {
      const file = path.join(dir, ".claude.json")
      const client = createClaudeCodePluginClient({
        configPath: () => file,
        settingsPath: () => path.join(dir, "settings.json"),
        integrationOn: () => true,
      })
      const servers = () =>
        (
          JSON.parse(fs.readFileSync(file).toString("utf8")) as {
            mcpServers: Record<string, unknown>
          }
        ).mcpServers

      writeConfig({})
      syncPluginClient(client)
      expect(Object.keys(servers())).toEqual(["maximal"])

      writeConfig({ auth: { enforce: true } })
      expect(syncPluginClient(client)).toBe(true)
      expect(servers()).toEqual({})
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test("wants nothing when the integration is off", () => {
    writeConfig({
      apps: { claudeCode: { enabled: false } },
      plugins: { alpha: { enabled: true, clients: ["claude-code"] } },
    })
    const client = fakeClient({ available: false })

    expect(syncPluginClient(client)).toBe(false)

    expect(client.calls).toEqual([{ desired: [], legacy: [] }])
  })

  test("passes the legacy names once, then clears them", () => {
    writeConfig({
      apps: { claudeCode: { enabled: true, mcpServers: ["alpha"] } },
    })
    const client = fakeClient()

    syncPluginClient(client)
    syncPluginClient(client)

    expect(client.calls.map((call) => call.legacy)).toEqual([["alpha"], []])
    expect(getConfig().apps?.claudeCode).toEqual({ enabled: true })
  })

  test("keeps the legacy names when the client's config can't be written", () => {
    writeConfig({ apps: { claudeCode: { mcpServers: ["alpha"] } } })
    expect(() => syncPluginClient(fakeClient({ fail: true }))).toThrow()
    expect(getConfig().apps?.claudeCode?.mcpServers).toEqual(["alpha"])
  })
})

/** Connector `alpha`, on, with this permission for Claude Desktop. */
function alpha(permission: "allow" | "block") {
  return {
    alpha: { enabled: true, access: { "app:claude-desktop": permission } },
  }
}

describe("Maximal's own tools' App Permissions row", () => {
  beforeEach(async () => {
    plugins = await startTestGateway([definePlugin("alpha", noop)])
  })

  test("Maximal's own entry follows its App Permissions row: written on Allow, removed on Block, keyed as before", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "client-sync-own-row-"))
    try {
      const file = path.join(dir, ".claude.json")
      const client = createClaudeCodePluginClient({
        configPath: () => file,
        settingsPath: () => path.join(dir, "settings.json"),
        integrationOn: () => true,
      })
      const servers = () =>
        (
          JSON.parse(fs.readFileSync(file).toString("utf8")) as {
            mcpServers: Record<string, Record<string, unknown>>
          }
        ).mcpServers
      const own = (permission: "allow" | "block") => ({
        maximal: { access: { "app:claude-code": permission } },
      })

      // No row yet (every existing config): Allow, with the app's key.
      writeConfig({ auth: { apiKeyEntries: [KEY_ENTRY] } })
      syncPluginClient(client)
      expect(servers().maximal).toEqual({
        type: "http",
        url: expect.stringMatching(/\/mcp\/maximal$/),
        headers: { Authorization: "Bearer claude-code-key-1" },
      })

      // Block removes it, even with every connector allowed for the app.
      writeConfig({
        auth: { apiKeyEntries: [KEY_ENTRY] },
        plugins: {
          ...own("block"),
          alpha: { enabled: true, access: { "app:claude-code": "allow" } },
        },
      })
      expect(syncPluginClient(client)).toBe(true)
      expect(Object.keys(servers())).toEqual(["maximal-alpha"])

      // Allow brings it back.
      writeConfig({
        auth: { apiKeyEntries: [KEY_ENTRY] },
        plugins: {
          ...own("allow"),
          alpha: { enabled: true, access: { "app:claude-code": "block" } },
        },
      })
      expect(syncPluginClient(client)).toBe(true)
      expect(Object.keys(servers())).toEqual(["maximal"])

      // The key rules still hold on Allow: keyless only while keys aren't
      // enforced, never minting a key for it, and none at all once enforced.
      writeConfig({ plugins: own("allow") })
      syncPluginClient(client)
      expect(servers().maximal.headers).toBeUndefined()
      expect(getConfig().auth?.apiKeyEntries ?? []).toEqual([])
      writeConfig({ auth: { enforce: true }, plugins: own("allow") })
      syncPluginClient(client)
      expect(servers()).toEqual({})
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test("the row is per app: Blocking one app leaves another's entry", () => {
    writeConfig({
      auth: { apiKeyEntries: [KEY_ENTRY] },
      plugins: { maximal: { access: { "app:claude-desktop": "block" } } },
    })
    const client = fakeClient()
    syncPluginClient(client)
    expect(client.calls[0]?.desired.map((entry) => entry.id)).toEqual([
      "maximal",
    ])
  })

  test("Claude Desktop gets the aggregate entry while the row Allows it or any connector does", () => {
    let managed: ReadonlyArray<ClaudeDesktopManagedMcpServer> = []
    const desktop = createClaudeDesktopPluginClient({
      configPath: () => path.join(os.tmpdir(), "no-such-desktop-config.json"),
      integrationOn: () => true,
      writable: () => true,
      updateManagedServers: (servers) => {
        if (JSON.stringify(servers) === JSON.stringify(managed)) return null
        managed = servers
        return servers.length > 0 ? "written" : "removed"
      },
    })
    const desktopKey = {
      ...KEY_ENTRY,
      id: "k2",
      label: "claude-desktop",
      key: "desktop-key-1",
    }
    const sync = (plugins: NonNullable<AppConfig["plugins"]>) => {
      writeConfig({ auth: { apiKeyEntries: [desktopKey] }, plugins })
      syncPluginClient(desktop)
      return managed.map((server) => server.name)
    }
    const blockOwn = {
      maximal: { access: { "app:claude-desktop": "block" as const } },
    }

    // No row (Allow) and no connector allowed: written, for maximal_api.
    expect(sync(alpha("block"))).toEqual(["maximal"])
    // The row Blocks Desktop and no connector is allowed: removed.
    expect(sync({ ...blockOwn, ...alpha("block") })).toEqual([])
    // A connector allowed for Desktop brings it back, with Desktop's key.
    expect(sync({ ...blockOwn, ...alpha("allow") })).toEqual(["maximal"])
    expect(managed[0]?.headers).toEqual({
      Authorization: "Bearer desktop-key-1",
    })
  })
})

describe("outside the serving process", () => {
  test("sync is a no-op without a running gateway", () => {
    writeConfig({
      plugins: { alpha: { enabled: true, clients: ["claude-code"] } },
      apps: { claudeCode: { mcpServers: ["alpha"] } },
    })
    const client = fakeClient()
    expect(syncPluginClient(client)).toBe(false)
    expect(client.calls).toEqual([])
    expect(getConfig().apps?.claudeCode?.mcpServers).toEqual(["alpha"])
  })

  test("uninstall removes every entry and the legacy record", () => {
    writeConfig({
      apps: { claudeCode: { enabled: true, mcpServers: ["alpha"] } },
    })
    const client = fakeClient()

    removePluginClientEntries(client)

    expect(client.calls).toEqual([{ desired: [], legacy: ["alpha"] }])
    expect(getConfig().apps?.claudeCode).toEqual({ enabled: true })
  })
})

describe("removeLegacyClaudeDesktopEntries", () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-cleanup-"))
    file = path.join(dir, "claude_desktop_config.json")
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  test("removes owned broker-adapter entries only, then clears the record", () => {
    const mine = { command: "node", args: ["server.js"] }
    const theirs = { command: "/opt/other/server" }
    fs.writeFileSync(
      file,
      JSON.stringify({
        preferences: { keep: true },
        mcpServers: {
          workiq: {
            command: String.raw`C:\Program Files\Maximal\maximal-mcp-broker.exe`,
            args: [
              "stdio-adapter",
              "--url",
              "http://127.0.0.1:4141/mcp/workiq",
            ],
            env: { MAXIMAL_MCP_API_KEY: "k" },
          },
          mine,
          theirs,
        },
      }),
    )
    writeConfig({
      apps: {
        claudeDesktop: { enabled: true, mcpServers: ["workiq", "mine"] },
      },
    })

    expect(removeLegacyClaudeDesktopEntries(file)).toEqual(["workiq"])

    const document: unknown =
      // eslint-disable-next-line unicorn/prefer-json-parse-buffer -- JSON.parse's type only accepts string
      JSON.parse(fs.readFileSync(file, "utf8"))
    expect(document).toEqual({
      preferences: { keep: true },
      mcpServers: { mine, theirs },
    })
    expect(getConfig().apps?.claudeDesktop).toEqual({ enabled: true })
  })

  test("does nothing without an ownership record", () => {
    fs.writeFileSync(file, JSON.stringify({ mcpServers: {} }))
    const before = fs.readFileSync(file, "utf8")
    expect(removeLegacyClaudeDesktopEntries(file)).toEqual([])
    expect(fs.readFileSync(file, "utf8")).toBe(before)
  })

  test("clears the record even when Desktop's config is gone", () => {
    writeConfig({ apps: { claudeDesktop: { mcpServers: ["workiq"] } } })
    expect(removeLegacyClaudeDesktopEntries(file)).toEqual([])
    expect(getConfig().apps?.claudeDesktop).toEqual({})
  })

  test("keeps the record while Desktop's config exists but can't be read", () => {
    // Partial / locked / unreadable files all come back as "no document".
    for (const unreadable of ['{ "mcpServers": { "workiq": ', ""]) {
      fs.writeFileSync(file, unreadable)
      writeConfig({ apps: { claudeDesktop: { mcpServers: ["workiq"] } } })
      expect(removeLegacyClaudeDesktopEntries(file)).toEqual([])
      expect(getConfig().apps?.claudeDesktop).toEqual({
        mcpServers: ["workiq"],
      })
      expect(fs.readFileSync(file, "utf8")).toBe(unreadable)
    }
    // A directory in the file's place (EISDIR) is unreadable too.
    fs.rmSync(file)
    fs.mkdirSync(file)
    expect(removeLegacyClaudeDesktopEntries(file)).toEqual([])
    expect(getConfig().apps?.claudeDesktop).toEqual({ mcpServers: ["workiq"] })
  })

  test("clears the record once a readable config has nothing of ours left", () => {
    fs.writeFileSync(file, JSON.stringify({ mcpServers: {} }))
    writeConfig({ apps: { claudeDesktop: { mcpServers: ["workiq"] } } })
    expect(removeLegacyClaudeDesktopEntries(file)).toEqual([])
    expect(getConfig().apps?.claudeDesktop).toEqual({})
  })
})
