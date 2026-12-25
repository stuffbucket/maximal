import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// The CLI puts the port into the 127.0.0.1 URL that carries the pairing
// token, so anything but a bare port number must stop it before a request.
// It also reads its defaults from MAXIMAL_FIGJAM_* (old FIGJAM_* names still
// work, warning on stderr only: agents parse stdout), and flags beat both.
const CLI = path.join(import.meta.dir, "..", "src", "cli.ts")
let home: string

type Env = Record<string, string | undefined>

// The caller's FigJam and app-folder variables never leak into a run.
function baseEnv(): Env {
  const env: Env = {}
  for (const [k, v] of Object.entries(process.env))
    if (!/^(?:MAXIMAL_)?FIGJAM_|^MAXIMAL_CONFIG_DIR$|^MAXIMAL_PORT$/.test(k))
      env[k] = v
  env.MAXIMAL_CONFIG_DIR = home
  return env
}

beforeAll(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), "figjam-cli-"))
})

afterAll(async () => {
  await rm(home, { recursive: true, force: true })
})

function run(args: Array<string>, extra: Env = {}) {
  const result = Bun.spawnSync([process.execPath, CLI, ...args], {
    env: { ...baseEnv(), ...extra },
    stdout: "pipe",
    stderr: "pipe",
  })
  return { code: result.exitCode, stderr: result.stderr.toString() }
}

describe("bridge port", () => {
  for (const bad of [
    "1@evil.example",
    "4150/x",
    "0",
    "65536",
    "123456",
    "0x50",
    "",
  ]) {
    test(`refuses MAXIMAL_FIGJAM_BRIDGE_PORT=${JSON.stringify(bad)}`, () => {
      const { code, stderr } = run(["status"], {
        MAXIMAL_FIGJAM_BRIDGE_PORT: bad,
      })
      expect(code).toBe(2)
      expect(stderr).toContain(
        "The bridge port must be a number from 1 to 65535",
      )
    })
  }

  test("refuses a --port that isn't a number", () => {
    const { code, stderr } = run(["--port", "1@evil.example", "status"])
    expect(code).toBe(2)
    expect(stderr).toContain(JSON.stringify("1@evil.example"))
  })

  test("refuses a missing --port value", () => {
    expect(run(["--port"]).code).toBe(2)
  })

  test("accepts a port number and goes on to call the bridge", () => {
    // Nothing listens on the discard port, so the call itself fails.
    const { code, stderr } = run(["status"], {
      MAXIMAL_FIGJAM_BRIDGE_PORT: "9",
    })
    expect(code).toBe(1)
    expect(stderr).toContain("the standalone bridge on port 9")
  })
})

describe("board, agent and port defaults", () => {
  const seen: Array<unknown> = []
  const bridge = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      seen.push(await req.json())
      return Response.json({ ok: true, result: "done" })
    },
  })

  afterAll(async () => {
    await bridge.stop(true)
  })

  // Async: a synchronous spawn would block the stand-in bridge's replies.
  async function call(args: Array<string>, extra: Env) {
    seen.length = 0
    const child = Bun.spawn([process.execPath, CLI, ...args], {
      env: { ...baseEnv(), ...extra },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    return { code, stdout, stderr, sent: seen[0] }
  }

  test("come from MAXIMAL_FIGJAM_*", async () => {
    const r = await call(["get_node", "{}"], {
      MAXIMAL_FIGJAM_BRIDGE_PORT: String(bridge.port),
      MAXIMAL_FIGJAM_BOARD: "env-board",
      MAXIMAL_FIGJAM_AGENT: "env-agent",
    })
    expect(r.code, r.stderr).toBe(0)
    expect(r.stderr).toBe("")
    expect(r.sent).toMatchObject({ board: "env-board", agent: "env-agent" })
  })

  test("--port, --board and --agent beat the environment", async () => {
    const r = await call(
      [
        "get_node",
        "{}",
        "--port",
        String(bridge.port),
        "--board",
        "flag-board",
        "--agent",
        "flag-agent",
      ],
      {
        MAXIMAL_FIGJAM_BRIDGE_PORT: "9",
        MAXIMAL_FIGJAM_BOARD: "env-board",
        MAXIMAL_FIGJAM_AGENT: "env-agent",
      },
    )
    expect(r.code, r.stderr).toBe(0)
    expect(r.sent).toMatchObject({ board: "flag-board", agent: "flag-agent" })
  })
})

// The CLI goes through the selected Maximal unless a standalone bridge's port
// is given on purpose, and never falls back from one to the other.
describe("route", () => {
  const maximal: Array<{ path: string; body: string }> = []
  const direct: Array<{ path: string; body: string }> = []
  let unavailable = false
  const record =
    (into: typeof maximal, label: string) => async (req: Request) => {
      const url = new URL(req.url)
      into.push({ path: url.pathname, body: await req.text() })
      if (unavailable)
        return Response.json(
          {
            error: {
              code: "FIGJAM_BRIDGE_UNAVAILABLE",
              message:
                "The FigJam bridge of this Maximal profile is not available (starting).",
            },
          },
          { status: 503 },
        )
      return Response.json({ ok: true, via: label })
    }
  const viaMaximal = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: record(maximal, "maximal"),
  })
  const standalone = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: record(direct, "standalone"),
  })

  afterAll(async () => {
    await viaMaximal.stop(true)
    await standalone.stop(true)
  })

  async function call(args: Array<string>, extra: Env = {}) {
    maximal.length = 0
    direct.length = 0
    const child = Bun.spawn([process.execPath, CLI, ...args], {
      env: { ...baseEnv(), ...extra },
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

  test("by default calls go through Maximal's /figjam/api, never straight to a bridge", async () => {
    const r = await call([
      "get_node",
      "{}",
      "--maximal-port",
      String(viaMaximal.port),
    ])
    expect(r.code, r.stderr).toBe(0)
    expect(maximal.map((m) => m.path)).toEqual(["/figjam/api/tool"])
    expect(direct).toEqual([])
  })

  test("MAXIMAL_PORT picks the Maximal, and --maximal-port beats it", async () => {
    const r = await call(["get_node", "{}"], {
      MAXIMAL_PORT: String(viaMaximal.port),
    })
    expect(r.code, r.stderr).toBe(0)
    expect(maximal).toHaveLength(1)
    const flag = await call(
      ["get_node", "{}", "--maximal-port", String(viaMaximal.port)],
      { MAXIMAL_PORT: "9" },
    )
    expect(flag.code, flag.stderr).toBe(0)
  })

  test("a standalone bridge is reached only by its explicit port, and status says so", async () => {
    const r = await call(["status", "--port", String(standalone.port)])
    expect(r.code, r.stderr).toBe(0)
    expect(direct.map((m) => m.path)).toEqual(["/status"])
    expect(maximal).toEqual([])
    expect((JSON.parse(r.stdout) as { route: unknown }).route).toEqual({
      via: "direct",
      port: standalone.port,
    })
  })

  test("through Maximal, status names the route it was given", async () => {
    const r = await call(["status", "--maximal-port", String(viaMaximal.port)])
    expect(r.code, r.stderr).toBe(0)
    expect(maximal.map((m) => m.path)).toEqual(["/figjam/api/status"])
  })

  test("both routes at once is refused", async () => {
    const r = await call([
      "status",
      "--port",
      String(standalone.port),
      "--maximal-port",
      String(viaMaximal.port),
    ])
    expect(r.code).toBe(2)
    expect(maximal).toEqual([])
    expect(direct).toEqual([])
  })

  test("Maximal not answering is an error that names it and tries nothing else, even with a standalone bridge listening", async () => {
    const r = await call(["status", "--maximal-port", "9"], {
      // A standalone bridge being up must not rescue the call.
      MAXIMAL_FIGJAM_BRIDGE_PORT: undefined,
    })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain("Maximal on port 9")
    expect(r.stderr).toContain("Nothing was tried elsewhere")
    expect(direct).toEqual([])
  })

  test("the selected profile's bridge being unavailable says so and exits 1", async () => {
    unavailable = true
    try {
      const r = await call(["tools", "--maximal-port", String(viaMaximal.port)])
      expect(r.code).toBe(1)
      expect(r.stderr).toContain("is not available (starting)")
      expect(direct).toEqual([])
    } finally {
      unavailable = false
    }
  })
})
