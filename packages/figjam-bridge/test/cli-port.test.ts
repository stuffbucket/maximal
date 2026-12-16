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
    if (
      !/^(?:MAXIMAL_)?FIGJAM_|^MAXIMAL_CONFIG_DIR$|^COPILOT_API_HOME$/.test(k)
    )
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

  test("still reads the deprecated FIGJAM_BRIDGE_PORT, and says so on stderr", () => {
    const { code, stderr } = run(["status"], { FIGJAM_BRIDGE_PORT: "0x50" })
    expect(code).toBe(2)
    expect(stderr).toContain(JSON.stringify("0x50"))
    expect(stderr).toContain(
      "FIGJAM_BRIDGE_PORT is deprecated; set MAXIMAL_FIGJAM_BRIDGE_PORT instead.",
    )
  })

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
    expect(stderr).toContain("http://127.0.0.1:9")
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

  test("still come from the deprecated FIGJAM_* names, warning on stderr and keeping stdout JSON", async () => {
    const r = await call(["get_node", "{}"], {
      FIGJAM_BRIDGE_PORT: String(bridge.port),
      FIGJAM_BOARD: "old-board",
      FIGJAM_AGENT: "old-agent",
    })
    expect(r.code, r.stderr).toBe(0)
    expect(JSON.parse(r.stdout)).toEqual({ ok: true, result: "done" })
    expect(r.sent).toMatchObject({ board: "old-board", agent: "old-agent" })
    for (const name of ["BRIDGE_PORT", "BOARD", "AGENT"])
      expect(r.stderr).toContain(
        `FIGJAM_${name} is deprecated; set MAXIMAL_FIGJAM_${name} instead.`,
      )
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
