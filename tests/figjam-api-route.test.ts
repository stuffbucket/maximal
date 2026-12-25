/**
 * `/figjam/api/*`: the bridge's HTTP API (what the `figjam` CLI and other
 * local tools call), forwarded by the selected Maximal profile to its own
 * bridge. The bridge's port stays private, the bridge's admin token still
 * authorizes every call, and nothing is ever sent to a different bridge.
 */

import { afterEach, describe, expect, test } from "bun:test"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import {
  type BridgeAvailability,
  createFigjamRoutes,
} from "~/routes/figjam/route"

import { loadPairingToken } from "../packages/figjam-bridge/src/chats-store"
import { startBridge } from "../packages/figjam-bridge/src/server"

const RELAY_KEY = "r".repeat(43)
const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function routes(
  availability: () => BridgeAvailability,
  profile: { kind: "development" | "production"; id: string } = {
    kind: "development",
    id: "ab12cd34ef56",
  },
  getRequestIp: () => string = () => "127.0.0.1",
): Hono {
  const app = new Hono()
  app.route(
    "/figjam",
    createFigjamRoutes({
      getRequestIp,
      availability,
      profile,
      relayKey: () => RELAY_KEY,
      maximalPort: () => 52_000,
    }),
  )
  return app
}

/** A bridge-shaped listener that records what reaches it. */
function listener(label: string) {
  const seen: Array<{ path: string; auth: string | null; body: string }> = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      seen.push({
        path: new URL(req.url).pathname,
        auth: req.headers.get("authorization"),
        body: await req.text(),
      })
      return Response.json({ ok: true, label, kind: "standalone" })
    },
  })
  cleanups.push(() => server.stop(true))
  return { port: server.port as number, seen }
}

async function appBridge() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "figjam-api-"))
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bridge = await startBridge({
    kind: "app",
    port: 0,
    dataDir: dir,
    relayKey: RELAY_KEY,
  })
  cleanups.push(() => bridge.stop())
  return { bridge, token: loadPairingToken({ dataDir: dir }) }
}

const call = (
  app: Hono,
  p: string,
  init: RequestInit & { token?: string } = {},
) =>
  app.request(`/figjam/api${p}`, {
    ...init,
    headers: {
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  })

describe("the selected profile's bridge", () => {
  test("a standalone listener on the preferred port is never reached: the app bridge answers, naming its profile and kind", async () => {
    const standalone = listener("standalone")
    const { bridge, token } = await appBridge()
    expect(bridge.port).not.toBe(standalone.port)
    const app = routes(() => ({ available: true, port: bridge.port }))

    const res = await call(app, "/status", { token })
    expect(res.status).toBe(200)
    const body: unknown = await res.json()
    expect(body).toMatchObject({
      bridge: { kind: "app" },
      route: {
        via: "maximal",
        profile: { kind: "development", id: "ab12cd34ef56" },
      },
    })
    expect(standalone.seen).toEqual([])
    // The private port is in neither the answer nor the route.
    expect(JSON.stringify(body)).not.toMatch(/"(?:preferredP|p)ort"/)
    expect(JSON.stringify(body)).not.toContain(String(bridge.port))
  })

  test("the bridge's own admin token still authorizes: no or a wrong token is refused by the bridge", async () => {
    const { bridge, token } = await appBridge()
    const app = routes(() => ({ available: true, port: bridge.port }))
    expect((await call(app, "/tools")).status).toBe(401)
    expect((await call(app, "/tools", { token: "wrong" })).status).toBe(401)
    expect((await call(app, "/tools", { token })).status).toBe(200)
    // Unauthenticated status is the bridge's limited one, plus the kind.
    const limited: unknown = await (await call(app, "/status")).json()
    expect(limited).toMatchObject({ paired: false, kind: "app" })
  })

  test("follows the bridge to a new port after a restart, never a cached one", async () => {
    const first = listener("before")
    const second = listener("after")
    let port = first.port
    const app = routes(() => ({ available: true, port }))
    await call(app, "/status", { token: "t" })
    port = second.port
    await call(app, "/status", { token: "t" })
    expect(first.seen).toHaveLength(1)
    expect(second.seen).toHaveLength(1)
  })

  test("two profiles reach only their own bridge, and a write goes only to the selected one", async () => {
    const a = listener("a")
    const b = listener("b")
    const appA = routes(() => ({ available: true, port: a.port }), {
      kind: "development",
      id: "aaaaaaaaaaaa",
    })
    const appB = routes(() => ({ available: true, port: b.port }), {
      kind: "development",
      id: "bbbbbbbbbbbb",
    })
    const write = JSON.stringify({
      name: "create_sticky",
      input: {},
      board: "only-this-board",
    })
    const res = await call(appB, "/tool", {
      method: "POST",
      token: "tok",
      body: write,
      headers: { "content-type": "application/json" },
    })
    expect(res.status).toBe(200)
    expect(a.seen).toEqual([])
    expect(b.seen).toEqual([{ path: "/tool", auth: "Bearer tok", body: write }])
    await call(appA, "/status", { token: "tok" })
    expect(a.seen).toHaveLength(1)
    expect(b.seen).toHaveLength(1)
  })

  test("an unavailable selected app answers 503 and sends nothing to any other bridge", async () => {
    const standalone = listener("standalone")
    for (const reason of [
      "disabled",
      "starting",
      "error",
      "unavailable",
    ] as const) {
      const app = routes(() => ({ available: false, reason }))
      const res = await call(app, "/tool", {
        method: "POST",
        token: "tok",
        body: "{}",
      })
      expect(res.status).toBe(503)
      expect(await res.json()).toMatchObject({
        error: { code: "FIGJAM_BRIDGE_UNAVAILABLE" },
        reason,
      })
    }
    expect(standalone.seen).toEqual([])
  })

  test("a bridge that stopped answering is unavailable, not another bridge", async () => {
    const gone = listener("gone")
    const port = gone.port
    for (const cleanup of cleanups.splice(0)) void cleanup()
    await Bun.sleep(20)
    const res = await call(
      routes(() => ({ available: true, port })),
      "/status",
    )
    expect(res.status).toBe(503)
    expect(await res.text()).not.toContain(String(port))
  })
})

const up = (port: number) => () => ({ available: true as const, port })

describe("who may call", () => {
  test("remote callers get a plain 404 and browser origins are refused", async () => {
    const target = listener("t")
    const remote = routes(up(target.port), undefined, () => "192.168.1.9")
    expect((await call(remote, "/status")).status).toBe(404)
    const local = routes(up(target.port))
    for (const origin of ["https://evil.example", "null"]) {
      const res = await call(local, "/status", { headers: { origin } })
      expect(res.status).toBe(403)
    }
    expect(target.seen).toEqual([])
  })

  test("only the bridge's HTTP API is reachable, never its panel socket", async () => {
    const target = listener("t")
    const app = routes(up(target.port))
    for (const p of ["/plugin", "/other", "//plugin", "/statusx"]) {
      expect((await call(app, p)).status).toBe(404)
    }
    expect(target.seen).toEqual([])
  })
})

describe("the figjam CLI end to end", () => {
  const cli = path.join(
    import.meta.dir,
    "..",
    "packages",
    "figjam-bridge",
    "src",
    "cli.ts",
  )

  async function runCli(args: Array<string>, configDir: string) {
    const env: Record<string, string | undefined> = Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !/^(?:MAXIMAL_)?FIGJAM_|^MAXIMAL_PORT$/.test(name),
      ),
    )
    env.MAXIMAL_CONFIG_DIR = configDir
    const child = Bun.spawn([process.execPath, cli, ...args], {
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    return { code, stdout, stderr }
  }

  test("a standalone bridge and an app bridge run side by side: the default reaches the app's, --port the standalone one", async () => {
    // A real standalone bridge in its own process and data directory.
    const standaloneDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "figjam-standalone-"),
    )
    cleanups.push(() =>
      fs.rmSync(standaloneDir, { recursive: true, force: true }),
    )
    const probe = Bun.serve({ port: 0, fetch: () => new Response("") })
    const standalonePort = probe.port as number
    await probe.stop(true)
    const standalone = Bun.spawn(
      [
        process.execPath,
        path.join(
          import.meta.dir,
          "..",
          "packages",
          "figjam-bridge",
          "src",
          "bridge.ts",
        ),
      ],
      {
        env: {
          ...process.env,
          MAXIMAL_CONFIG_DIR: standaloneDir,
          MAXIMAL_FIGJAM_BRIDGE_PORT: String(standalonePort),
          MAXIMAL_FIGJAM_PLUGIN_OUT: path.join(standaloneDir, "plugin"),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    cleanups.push(() => {
      standalone.kill()
    })
    for (let i = 0; i < 200; i++) {
      if (
        await fetch(`http://127.0.0.1:${standalonePort}/status`).then(
          (r) => r.ok,
          () => false,
        )
      )
        break
      await Bun.sleep(25)
    }

    // The app's bridge, on another port, behind the selected Maximal.
    const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "figjam-app-"))
    cleanups.push(() => fs.rmSync(appDir, { recursive: true, force: true }))
    const app = await startBridge({
      kind: "app",
      port: 0,
      dataDir: appDir,
      relayKey: RELAY_KEY,
    })
    cleanups.push(() => app.stop())
    expect(app.port).not.toBe(standalonePort)
    const maximal = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: routes(() => ({ available: true, port: app.port })).fetch,
    })
    cleanups.push(() => maximal.stop(true))
    const through = ["--maximal-port", String(maximal.port)]

    const viaMaximal = await runCli(["status", ...through], appDir)
    expect(viaMaximal.code, viaMaximal.stderr).toBe(0)
    expect(JSON.parse(viaMaximal.stdout)).toMatchObject({
      paired: true,
      bridge: { kind: "app" },
      route: {
        via: "maximal",
        profile: { kind: "development", id: "ab12cd34ef56" },
      },
    })

    const direct = await runCli(
      ["status", "--port", String(standalonePort)],
      standaloneDir,
    )
    expect(direct.code, direct.stderr).toBe(0)
    expect(JSON.parse(direct.stdout)).toMatchObject({
      bridge: { kind: "standalone" },
      route: { via: "direct", port: standalonePort },
    })

    // The standalone bridge's token does not authorize the app's bridge.
    const wrong = await runCli(["tools", ...through], standaloneDir)
    expect(wrong.code).toBe(1)

    // Selected app unavailable: an error, not the standalone bridge.
    await app.stop()
    const down = await runCli(["status", ...through], appDir)
    expect(down.code).toBe(1)
    expect(down.stderr).toContain("Maximal on port")
  }, 30_000)
})
