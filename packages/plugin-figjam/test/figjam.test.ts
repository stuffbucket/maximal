/**
 * The FigJam plugin against the real bridge: a fake panel connects over
 * WebSocket the way the Figma plugin does, on a spare port with a temporary
 * data directory (never the real one, never port 4150).
 */
import { createPluginHost } from "@stuffbucket/maximal-plugin-host"
import {
  ExclusiveResourceLeaseRegistry,
  type HostServices,
} from "@stuffbucket/maximal-plugin-sdk"
import {
  createFileStorage,
  createStorageSettingsAuthority,
} from "@stuffbucket/maximal-plugin-sdk/runtime"
import { loadPlugin, waitFor } from "@stuffbucket/maximal-plugin-sdk/testing"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import {
  createFigjamPlugin,
  FIGMA_PLUGIN_DIR,
  type FigjamPluginOptions,
  importDetail,
  importSteps,
} from "../src/index"
import { pairActionIds } from "../src/status"

type Loaded = Awaited<ReturnType<typeof loadPlugin>>

let root: string
let dataDir: string
let storageDir: string
let port: number
const cleanups: Array<() => Promise<void> | void> = []

function ignore(): void {}

function freePort(): number {
  const probe = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  })
  const { port: free } = probe
  probe.stop(true)
  return free
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "figjam-plugin-"))
  dataDir = path.join(root, "data")
  storageDir = path.join(root, "plugins")
  port = freePort()
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  await rm(root, { recursive: true, force: true })
})

async function load(
  config: Record<string, unknown> = {},
  maximalPort?: number,
  pluginOptions: FigjamPluginOptions = {},
): Promise<Loaded> {
  const loaded = await loadPlugin(
    createFigjamPlugin({ dataDir, ...pluginOptions }),
    { port, ...config },
    { storageDir, ...(maximalPort === undefined ? {} : { maximalPort }) },
  )
  cleanups.push(() => loaded.dispose())
  return loaded
}

async function loadCandidate() {
  const pluginStorage = path.join(storageDir, "figjam")
  await mkdir(pluginStorage, { recursive: true })
  await writeFile(
    path.join(pluginStorage, "settings.json"),
    JSON.stringify({
      $schema: "maximal-plugin-settings/1",
      plugin: "figjam",
      version: 1,
      config: { port },
    }),
  )
  const storage = createFileStorage(storageDir)
  const host: HostServices = {
    appVersion: "1.0.0",
    maximalPort: () => 4141,
    logger: {
      debug: ignore,
      info: ignore,
      warn: ignore,
      error: ignore,
    },
    openExternal: () => Promise.resolve(),
  }
  const gateway = createPluginHost({
    plugins: [createFigjamPlugin({ dataDir })],
    services: {
      host,
      storageRoot: storageDir,
      storage,
      settingsAuthority: createStorageSettingsAuthority(storage),
    },
    resourceActivation: {
      mode: "candidate",
      leases: new ExclusiveResourceLeaseRegistry(),
    },
  })
  cleanups.push(() => gateway.dispose())
  await gateway.reconcile({ figjam: { enabled: true } })
  return gateway
}

const status = (loaded: Loaded) => loaded.status()
const noticeList = (loaded: Loaded) =>
  loaded.testbed.events
    .filter((event) => event.type === "notice")
    .map((event) => event.notice)
const fact = (loaded: Loaded, label: string) =>
  status(loaded)?.facts?.find((item) => item.label === label)?.value
const actionIds = (loaded: Loaded) =>
  (status(loaded)?.actions ?? []).map((action) => action.id)
const attentionIds = (loaded: Loaded) =>
  (status(loaded)?.attention?.actions ?? []).map((action) => action.id)
const statusIs = (loaded: Loaded, code: string) => () =>
  status(loaded)?.code === code

async function portIsFree(candidate: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${candidate}/status`)
    return false
  } catch {
    return true
  }
}

interface Panel {
  ws: WebSocket
  seen: Array<PanelMessage>
  opened: Promise<boolean>
  next(type: string): Promise<PanelMessage>
}

interface PanelMessage {
  type: string
  token?: string
  clientId?: string
}

const pluginFile = (name: string) =>
  path.join(storageDir, "figjam", FIGMA_PLUGIN_DIR, name)

/** The relay key stamped into the panel the plugin wrote, as the panel reads it. */
async function generatedRelayKey(): Promise<string> {
  const html = await readFile(pluginFile("ui.html"), "utf8")
  const line = /^const PANEL_BUILD = (.*);$/m.exec(html)
  if (!line) throw new Error("no PANEL_BUILD line in ui.html")
  return (JSON.parse(line[1]) as { relayKey: string }).relayKey
}

/**
 * A fake panel, the way the Figma plugin connects: opaque `Origin: null`, the
 * relay key as its subprotocol, then a hello (with its token once paired).
 */
function openPanel(
  name: string,
  options: { protocols: Array<string>; token?: string },
): Panel {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/plugin`, {
    protocols: options.protocols,
    headers: { origin: "null" },
  })
  const seen: Array<PanelMessage> = []
  const waiters: Array<{ type: string; resolve: (m: PanelMessage) => void }> =
    []
  ws.addEventListener("open", () => {
    ws.send(
      JSON.stringify({
        type: "hello",
        session: name,
        board: { name: "Roadmap", boardId: "plugin1", fileKey: "kplugin1" },
        plugin: { version: "test" },
        tools: [],
        ...(options.token === undefined ? {} : { token: options.token }),
      }),
    )
  })
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as PanelMessage
    seen.push(message)
    for (const waiter of waiters.filter((item) => item.type === message.type))
      waiter.resolve(message)
  })
  const opened = new Promise<boolean>((resolve) => {
    ws.addEventListener("open", () => resolve(true))
    ws.addEventListener("error", () => resolve(false))
    ws.addEventListener("close", () => resolve(false))
  })
  cleanups.push(() => ws.close())
  return {
    ws,
    seen,
    opened,
    next: (type) => {
      const found = seen.find((message) => message.type === type)
      return found ?
          Promise.resolve(found)
        : new Promise((resolve) => waiters.push({ type, resolve }))
    },
  }
}

/** Load, build the Figma plugin, and open a panel holding its relay key. */
async function loadBuilt(): Promise<Loaded> {
  const loaded = await load()
  await waitFor(statusIs(loaded, "plugin-not-built"))
  await loaded.runAction("setup")
  await waitFor(statusIs(loaded, "ready"))
  return loaded
}

describe("FigJam plugin: setup", () => {
  test("needs setup until the Figma plugin is built, then shows the manifest", async () => {
    const loaded = await load()
    await waitFor(statusIs(loaded, "plugin-not-built"))
    expect(status(loaded)).toMatchObject({
      state: "needs-setup",
      actions: [{ id: "setup", label: "Set up the Figma plugin" }],
    })
    expect(fact(loaded, "Internal port")).toBe(String(port))

    await loaded.runAction("setup")
    await waitFor(statusIs(loaded, "ready"))
    const manifestPath = path.join(
      storageDir,
      "figjam",
      FIGMA_PLUGIN_DIR,
      "manifest.json",
    )
    expect(fact(loaded, "Plugin file to import")).toBe(manifestPath)
    expect(status(loaded)?.facts).toContainEqual({
      label: "Plugin file to import",
      value: manifestPath,
      path: true,
    })
    expect(status(loaded)?.detail).toBe(importDetail(process.platform))
    expect(status(loaded)?.steps).toEqual(importSteps(process.platform))
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      networkAccess: { devAllowedDomains: Array<string> }
    }
    // Maximal's origin only: the panel reaches the bridge through it, so the
    // bridge's port is nowhere in the manifest.
    expect(manifest.networkAccess.devAllowedDomains).toEqual([
      "http://localhost:4141",
      "ws://localhost:4141",
    ])
    expect(JSON.stringify(manifest)).not.toContain(String(port))
  })

  test("tells the Figma plugin the port Maximal serves on, and ignores an old maximalPort setting", async () => {
    // 5141 comes from the host; the old config value must not win or fail.
    const loaded = await load({ maximalPort: 4999 }, 5141)
    await waitFor(statusIs(loaded, "plugin-not-built"))
    await loaded.runAction("setup")
    await waitFor(statusIs(loaded, "ready"))
    const manifest = JSON.parse(
      await readFile(
        path.join(storageDir, "figjam", FIGMA_PLUGIN_DIR, "manifest.json"),
        "utf8",
      ),
    ) as { networkAccess: { devAllowedDomains: Array<string> } }
    expect(manifest.networkAccess.devAllowedDomains).toEqual([
      "http://localhost:5141",
      "ws://localhost:5141",
    ])
    // The panel dials the same origin the manifest allows (the bridge through
    // it: no bridge port), with this process's relay key.
    const ui = await readFile(
      path.join(storageDir, "figjam", FIGMA_PLUGIN_DIR, "ui.html"),
      "utf8",
    )
    const key = await generatedRelayKey()
    expect(key).toMatch(/^[\w-]{43}$/)
    expect(ui).toContain(
      `{"maximalPort":5141,"bridgePort":0,"relayKey":"${key}",`,
    )
  })

  test("rebuilds on start when the panel was stamped with other ports", async () => {
    const first = await load()
    await waitFor(statusIs(first, "plugin-not-built"))
    await first.runAction("setup")
    await waitFor(statusIs(first, "ready"))
    await first.dispose()
    await waitFor(() => portIsFree(port))

    const uiPath = path.join(storageDir, "figjam", FIGMA_PLUGIN_DIR, "ui.html")
    const current = await readFile(uiPath, "utf8")
    // Same version, same manifest and key, but a panel built for other ports.
    const key = await generatedRelayKey()
    const stale = current.replace(
      /^const PANEL_BUILD = .*;$/m,
      `const PANEL_BUILD = {"maximalPort":1,"bridgePort":2,"relayKey":"${key}","profile":"","dev":true};`,
    )
    expect(stale).not.toBe(current)
    await writeFile(uiPath, stale)

    const second = await load()
    await waitFor(statusIs(second, "ready"))
    expect(await readFile(uiPath, "utf8")).toBe(current)
  })

  test("rebuilds on start when the folder is stale", async () => {
    const first = await load()
    await waitFor(statusIs(first, "plugin-not-built"))
    await first.runAction("setup")
    await waitFor(statusIs(first, "ready"))
    await first.dispose()
    await waitFor(() => portIsFree(port))

    const codePath = path.join(
      storageDir,
      "figjam",
      FIGMA_PLUGIN_DIR,
      "code.js",
    )
    const current = await readFile(codePath, "utf8")
    const stale = current.replace(
      /^var PLUGIN_VERSION = ".*"$/m,
      'var PLUGIN_VERSION = "0.0.1"',
    )
    expect(stale).not.toBe(current)
    await writeFile(codePath, stale)

    const second = await load()
    await waitFor(statusIs(second, "ready"))
    expect(await readFile(codePath, "utf8")).toBe(current)
  })

  test("rebuilds on start when generated content differs but version and ports match", async () => {
    const first = await load()
    await waitFor(statusIs(first, "plugin-not-built"))
    await first.runAction("setup")
    await waitFor(statusIs(first, "ready"))
    await first.dispose()
    await waitFor(() => portIsFree(port))

    const dir = path.join(storageDir, "figjam", FIGMA_PLUGIN_DIR)
    const expected: Record<string, string> = {}
    for (const name of ["code.js", "ui.html", "manifest.json"]) {
      expected[name] = await readFile(path.join(dir, name), "utf8")
    }
    // The same version and ports, but the sandbox, panel and manifest differ.
    await writeFile(path.join(dir, "code.js"), `${expected["code.js"]}\n// old`)
    await writeFile(path.join(dir, "ui.html"), "<!-- old panel -->")
    await writeFile(
      path.join(dir, "manifest.json"),
      expected["manifest.json"].replace('"api": "1.0.0"', '"api": "0.9.0"'),
    )

    const second = await load()
    await waitFor(statusIs(second, "ready"))
    for (const [name, contents] of Object.entries(expected)) {
      expect(await readFile(path.join(dir, name), "utf8")).toBe(contents)
    }
  })

  test("rebuilds on start when a managed file is missing", async () => {
    const first = await load()
    await waitFor(statusIs(first, "plugin-not-built"))
    await first.runAction("setup")
    await waitFor(statusIs(first, "ready"))
    await first.dispose()
    await waitFor(() => portIsFree(port))

    const uiPath = path.join(storageDir, "figjam", FIGMA_PLUGIN_DIR, "ui.html")
    const panel = await readFile(uiPath, "utf8")
    await rm(uiPath)

    const second = await load()
    await waitFor(statusIs(second, "ready"))
    expect(await readFile(uiPath, "utf8")).toBe(panel)
  })

  test("stamps this process's relay key into ui.html alone, and rebuilds a folder holding another key", async () => {
    const first = await loadBuilt()
    const key = await generatedRelayKey()
    expect(key).toMatch(/^[\w-]{43}$/)
    expect(await readFile(pluginFile("manifest.json"), "utf8")).not.toContain(
      key,
    )
    expect(await readFile(pluginFile("code.js"), "utf8")).not.toContain(key)
    expect(JSON.stringify(status(first))).not.toContain(key)
    expect((await stat(pluginFile("ui.html"))).mode & 0o777).toBe(0o600)
    await first.dispose()
    await waitFor(() => portIsFree(port))

    // A folder another process wrote carries a key no bridge here accepts.
    const ui = await readFile(pluginFile("ui.html"), "utf8")
    await writeFile(pluginFile("ui.html"), ui.replace(key, "A".repeat(43)))
    const second = await load()
    await waitFor(statusIs(second, "ready"))
    expect(await generatedRelayKey()).toBe(key)
  })
})

describe("FigJam plugin: pairing", () => {
  test("a panel asks, the notice and actions appear, approving pairs it", async () => {
    const loaded = await loadBuilt()

    const panel = openPanel("test-lynx", {
      protocols: [await generatedRelayKey()],
    })
    await panel.next("pair-pending")
    await waitFor(() =>
      attentionIds(loaded).some((id) => id.startsWith("approve")),
    )

    const notices = loaded.testbed.events.filter(
      (event) => event.type === "notice",
    )
    expect(notices.map((event) => event.notice)).toEqual([
      {
        code: "figjam-pair-requested",
        message:
          'A FigJam panel ("test-lynx") on board "Roadmap" wants to connect.',
        params: { name: "test-lynx", board: "Roadmap" },
      },
    ])
    expect(fact(loaded, "Waiting for approval")).toBe(
      'test-lynx (board "Roadmap", file kplugin1)',
    )
    // Approve and Deny are not inline buttons: the dialog and the tray carry them.
    expect(actionIds(loaded)).toEqual(["setup"])

    // The ids follow the panel's name, not a counter, and the status asks
    // for attention while the request waits.
    const { approveId: approve, denyId } = pairActionIds("test-lynx")
    expect(approve).toMatch(/^approve-test-lynx-[0-9a-f]{8}$/)
    const attention = status(loaded)?.attention
    expect(attention).toMatchObject({
      summary:
        'A FigJam panel ("test-lynx") on board "Roadmap" wants to connect',
      actions: [
        { id: approve, label: 'Approve "test-lynx"', kind: "primary" },
        { id: denyId, label: 'Deny "test-lynx"', kind: "secondary" },
      ],
    })
    // The dialog's request names the panel, board and file and carries the same ids.
    expect(attention?.requests).toHaveLength(1)
    const [request] = attention?.requests ?? []
    expect(request.title).toBe('Let the FigJam panel "test-lynx" connect?')
    expect(request.detail).toContain("read and change the board")
    expect(request.facts).toContainEqual({ label: "Panel", value: "test-lynx" })
    expect(request.facts).toContainEqual({ label: "Board", value: "Roadmap" })
    expect(request.facts).toContainEqual({ label: "File", value: "kplugin1" })
    expect(request.approve).toEqual({
      id: approve,
      label: "Approve",
      kind: "primary",
    })
    expect(request.decline).toEqual({
      id: denyId,
      label: "Deny",
      kind: "secondary",
    })

    await loaded.runAction(approve)
    await panel.next("paired")
    await waitFor(() => fact(loaded, "Connected boards") === "Roadmap")
    expect(fact(loaded, "Waiting for approval")).toBe("None")
    expect(actionIds(loaded)).toEqual(["setup"])
    expect(status(loaded)?.attention).toBeUndefined()
    expect(loaded.actions().filter((id) => id !== "setup")).not.toContain(
      approve,
    )
  })

  test("an expired request is told about once the panel stops asking", async () => {
    const loaded = await load({}, undefined, { pairTtlS: 1 })
    await waitFor(statusIs(loaded, "plugin-not-built"))
    await loaded.runAction("setup")
    await waitFor(statusIs(loaded, "ready"))
    const key = await generatedRelayKey()
    const codes = () =>
      loaded.testbed.events
        .filter((event) => event.type === "notice")
        .map((event) => event.notice?.code)

    // The panel re-sends an expired request once by itself: not a lapse.
    const first = openPanel("late-lynx", { protocols: [key] })
    await first.next("pair-expired")
    const again = openPanel("late-lynx", { protocols: [key] })
    await again.next("pair-pending")
    // Its second request expires too, and it stops asking.
    await again.next("pair-expired")
    await waitFor(() => codes().includes("figjam-pair-expired"), {
      timeoutMs: 8000,
    })
    expect(codes()).toEqual([
      "figjam-pair-requested",
      "figjam-pair-requested",
      "figjam-pair-expired",
    ])
    const expired = loaded.testbed.events.find(
      (event) => event.notice?.code === "figjam-pair-expired",
    )
    expect(expired?.notice?.params).toEqual({ name: "late-lynx" })
  }, 20_000)

  test("a forged Origin: null panel without the generated key raises no request", async () => {
    const loaded = await loadBuilt()
    const key = await generatedRelayKey()
    const forged = [
      openPanel("forged-lynx", { protocols: [] }),
      openPanel("forged-lynx", { protocols: ["A".repeat(43)] }),
      openPanel("forged-lynx", { protocols: [key.slice(1)] }),
    ]
    for (const panel of forged) expect(await panel.opened).toBe(false)
    await Bun.sleep(50)
    expect(fact(loaded, "Waiting for approval")).toBe("None")
    expect(status(loaded)?.attention).toBeUndefined()
    expect(actionIds(loaded)).toEqual(["setup"])
    expect(
      loaded.testbed.events.filter((event) => event.type === "notice"),
    ).toEqual([])
  })

  test("the generated panel reconnects with its token, without a new request", async () => {
    const loaded = await loadBuilt()
    const key = await generatedRelayKey()
    const first = openPanel("again-lynx", { protocols: [key] })
    await first.next("pair-pending")
    await waitFor(() =>
      attentionIds(loaded).some((id) => id.startsWith("approve")),
    )
    await loaded.runAction(pairActionIds("again-lynx").approveId)
    const { token } = await first.next("paired")
    expect(token).toBeDefined()
    first.ws.close()
    await waitFor(() => fact(loaded, "Connected boards") === "None")

    const again = openPanel("again-lynx", { protocols: [key], token })
    await again.next("paired")
    await waitFor(() => fact(loaded, "Connected boards") === "Roadmap")
    expect(again.seen.map((message) => message.type)).not.toContain(
      "pair-pending",
    )
    // The pairing was announced; the token reconnect says who joined.
    expect(noticeList(loaded).map((notice) => notice?.code)).toEqual([
      "figjam-pair-requested",
      "figjam-panel-joined",
    ])
    expect(noticeList(loaded)[1]).toEqual({
      code: "figjam-panel-joined",
      message: 'FigJam panel "again-lynx" joined from file "Roadmap".',
      params: { name: "again-lynx", board: "Roadmap" },
    })
    expect(status(loaded)?.attention).toBeUndefined()
  })

  test("a panel that keeps reconnecting is announced once", async () => {
    const loaded = await loadBuilt()
    const key = await generatedRelayKey()
    const first = openPanel("loop-lynx", { protocols: [key] })
    await first.next("pair-pending")
    await waitFor(() =>
      attentionIds(loaded).some((id) => id.startsWith("approve")),
    )
    await loaded.runAction(pairActionIds("loop-lynx").approveId)
    const { token } = await first.next("paired")
    first.ws.close()
    for (let i = 0; i < 4; i++) {
      await waitFor(() => fact(loaded, "Connected boards") === "None")
      const again = openPanel("loop-lynx", { protocols: [key], token })
      await again.next("paired")
      await waitFor(() => fact(loaded, "Connected boards") === "Roadmap")
      again.ws.close()
    }
    await waitFor(() => fact(loaded, "Connected boards") === "None")
    expect(
      noticeList(loaded).filter(
        (notice) => notice?.code === "figjam-panel-joined",
      ),
    ).toHaveLength(1)
  })

  test("denying clears the request and its actions", async () => {
    const loaded = await loadBuilt()

    const panel = openPanel("test-koala", {
      protocols: [await generatedRelayKey()],
    })
    await panel.next("pair-pending")
    await waitFor(() =>
      attentionIds(loaded).some((id) => id.startsWith("deny")),
    )
    const deny = attentionIds(loaded).find((id) => id.startsWith("deny"))
    if (deny === undefined) throw new Error("no deny action")
    await loaded.runAction(deny)
    await waitFor(() => fact(loaded, "Waiting for approval") === "None")
    expect(actionIds(loaded)).toEqual(["setup"])
    expect(status(loaded)?.attention).toBeUndefined()
    expect(loaded.actions()).not.toContain(deny)
  })

  test("action ids are valid, stable per name, and distinct for names that sanitize alike", () => {
    const valid = /^[a-z0-9][\w.-]{0,63}$/i
    for (const name of ["x", "Test Lynx!", "日本語", "a".repeat(200), ""]) {
      const { approveId, denyId } = pairActionIds(name)
      expect(approveId).toMatch(valid)
      expect(denyId).toMatch(valid)
      expect(pairActionIds(name)).toEqual({ approveId, denyId })
    }
    expect(pairActionIds("a b").approveId).not.toBe(
      pairActionIds("a-b").approveId,
    )
  })
})

describe("FigJam plugin: the port", () => {
  test("a candidate declares the port without binding before commit", async () => {
    const gateway = await loadCandidate()

    expect(await portIsFree(port)).toBe(true)
    expect(gateway.resourceLifecycle().list()).toMatchObject([
      {
        pluginId: "figjam",
        declaration: {
          mode: "exclusive",
          resources: [`figjam-bridge:${port}`],
        },
        phase: "prepared",
      },
    ])

    await gateway.resourceLifecycle().commit()
    expect(await portIsFree(port)).toBe(false)
    await gateway.resourceLifecycle().revoke()
    expect(await portIsFree(port)).toBe(true)
  })

  test("stopping the plugin frees the port", async () => {
    const loaded = await load()
    await waitFor(statusIs(loaded, "plugin-not-built"))
    expect(await portIsFree(port)).toBe(false)
    await loaded.dispose()
    await waitFor(() => portIsFree(port))
  })

  test("a taken port moves the bridge to the next free one and the status says so", async () => {
    const blocker = Bun.listen({
      hostname: "127.0.0.1",
      port,
      socket: { data() {} },
    })
    cleanups.push(() => {
      blocker.stop(true)
    })
    const loaded = await load()
    await waitFor(statusIs(loaded, "plugin-not-built"))
    expect(Number(fact(loaded, "Internal port"))).toBeGreaterThan(port)
    expect(fact(loaded, "Preferred port (in use)")).toBe(String(port))
    expect(
      loaded.testbed.host.logs.some(
        (record) =>
          record.level === "info" && record.message.includes("was taken"),
      ),
    ).toBe(true)
  })

  test("a bridge port that moves never touches the plugin folder, and a rebuild writes the same bytes", async () => {
    const first = await load()
    await waitFor(statusIs(first, "plugin-not-built"))
    await first.runAction("setup")
    await waitFor(statusIs(first, "ready"))
    await first.dispose()
    await waitFor(() => portIsFree(port))

    const names = ["code.js", "ui.html", "manifest.json"]
    const before: Record<string, string> = {}
    const marker = new Date(Date.now() - 60_000)
    for (const name of names) {
      before[name] = await readFile(pluginFile(name), "utf8")
      await utimes(pluginFile(name), marker, marker)
    }
    // Nothing in the plugin names a bridge port, whichever it binds.
    expect(before["ui.html"]).toContain('"bridgePort":0')
    expect(before["manifest.json"]).not.toContain(String(port))

    // The preferred port is taken, so the bridge binds the next free one.
    const blocker = Bun.listen({
      hostname: "127.0.0.1",
      port,
      socket: { data() {} },
    })
    cleanups.push(() => {
      blocker.stop(true)
    })
    const second = await load()
    await waitFor(statusIs(second, "ready"))
    expect(Number(fact(second, "Internal port"))).toBeGreaterThan(port)
    for (const name of names) {
      expect(await readFile(pluginFile(name), "utf8")).toBe(before[name])
      // Not rewritten at all, not just rewritten identically.
      expect((await stat(pluginFile(name))).mtimeMs).toBeCloseTo(
        marker.getTime(),
        -3,
      )
    }

    // A deliberate rebuild while the bridge is on the moved port: same bytes.
    await second.runAction("setup")
    await waitFor(statusIs(second, "ready"))
    for (const name of names) {
      expect(await readFile(pluginFile(name), "utf8")).toBe(before[name])
    }
  })

  test("when no port is free the status is an error, and Try again works once one is", async () => {
    const blocker = Bun.listen({
      hostname: "127.0.0.1",
      port,
      socket: { data() {} },
    })
    cleanups.push(() => {
      blocker.stop(true)
    })
    const loaded = await load({}, undefined, { portAttempts: 1 })
    await waitFor(statusIs(loaded, "port-in-use"))
    expect(status(loaded)).toMatchObject({
      state: "error",
      summary: `No free port from ${port} up`,
      actions: [{ id: "retry", label: "Try again" }],
    })
    // Starting on its own, it says so; a Try again answers on the page.
    const notices = () =>
      loaded.testbed.events
        .filter((event) => event.type === "notice")
        .map((event) => event.notice)
    expect(notices()).toEqual([
      {
        code: "figjam-bridge-failed",
        message: `The FigJam bridge didn't start: No free port from ${port} up.`,
      },
    ])
    await loaded.runAction("retry").catch(() => undefined)
    expect(notices()).toHaveLength(1)

    blocker.stop(true)
    await loaded.runAction("retry")
    await waitFor(statusIs(loaded, "plugin-not-built"))
    expect(existsSync(path.join(dataDir, "figjam"))).toBe(true)
  })
})

const manifestOf = async (): Promise<{ id: string; name: string }> =>
  JSON.parse(await readFile(pluginFile("manifest.json"), "utf8")) as {
    id: string
    name: string
  }

async function setUp(profile: FigjamPluginOptions["profile"]) {
  const loaded = await load({}, undefined, { profile })
  await waitFor(statusIs(loaded, "plugin-not-built"))
  await loaded.runAction("setup")
  await waitFor(statusIs(loaded, "ready"))
  return loaded
}

const lines = (loaded: Loaded, level: string) =>
  loaded.testbed.host.logs
    .filter((record) => record.level === level)
    .map((record) => record.message)

describe("FigJam plugin: profiles", () => {
  test("a development profile gets its own plugin id and name, and says so in the status", async () => {
    const loaded = await setUp({ kind: "development", id: "ab12cd34ef56" })
    expect(await manifestOf()).toMatchObject({
      id: "maximal-figjam-agent-dev-ab12cd34ef56",
      name: "Maximal Agent (dev ab12cd34)",
    })
    expect(fact(loaded, "Figma plugin")).toBe("Maximal Agent (dev ab12cd34)")
    // The status names the selected profile and that this is the app's bridge.
    expect(fact(loaded, "Profile")).toBe("development ab12cd34ef56")
    expect(fact(loaded, "Bridge")).toContain("Maximal app bridge")
  })

  test("production keeps the shared plugin id", async () => {
    const loaded = await setUp({ kind: "production", id: "production" })
    expect((await manifestOf()).id).toBe("maximal-figjam-agent-dev")
    expect(fact(loaded, "Profile")).toBe("production")
  })

  test("a changed profile rebuilds the folder in the same place", async () => {
    const first = await setUp({ kind: "development", id: "ab12cd34ef56" })
    await first.dispose()
    await waitFor(() => portIsFree(port))
    const second = await load({}, undefined, {
      profile: { kind: "development", id: "0f0f0f0f0f0f" },
    })
    await waitFor(statusIs(second, "ready"))
    expect((await manifestOf()).id).toBe(
      "maximal-figjam-agent-dev-0f0f0f0f0f0f",
    )
  })

  test("development logs the bind, and pairing, by name only; production stays quiet", async () => {
    const dev = await setUp({ kind: "development", id: "ab12cd34ef56" })
    const panel = openPanel("log-lynx", {
      protocols: [await generatedRelayKey()],
    })
    await panel.next("pair-pending")
    await waitFor(() =>
      lines(dev, "info").some((line) => line.includes('"log-lynx" asked')),
    )
    expect(
      lines(dev, "info").some((line) => line.includes("listening on")),
    ).toBe(true)
    expect(lines(dev, "info").join("\n")).not.toMatch(/token/i)
    expect(JSON.stringify(dev.testbed.host.logs)).not.toContain(
      await generatedRelayKey(),
    )
    await dev.dispose()
    await waitFor(() => portIsFree(port))

    const prod = await load({}, undefined, {
      profile: { kind: "production", id: "production" },
    })
    await waitFor(statusIs(prod, "ready"))
    expect(lines(prod, "info")).toEqual([])
    expect(
      lines(prod, "debug").some((line) => line.includes("listening")),
    ).toBe(true)
  })
})

describe("import steps", () => {
  test("name the keystrokes of the OS the app runs on", () => {
    expect(importSteps("darwin").join("\n")).toContain("⌘⇧G")
    expect(importSteps("win32").join("\n")).toContain("File name")
    expect(importSteps("linux").join("\n")).toContain("Ctrl+L")
  })

  test("say plainly that Linux has no official Figma desktop app", () => {
    expect(importDetail("linux")).toContain("figma-linux")
    expect(importDetail("darwin")).not.toContain("Linux")
  })
})
