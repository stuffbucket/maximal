// Joins: a panel that reconnects with its token, and an agent's first call.
// The panel's approval is announced elsewhere (`pair-requested`), so only the
// token path says "token". An agent session is one per verified process,
// however many calls it makes; what an agent calls itself is carried only
// beside the process found behind its socket.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { PeerProcess } from "../src/peer"
import type { BridgeEvent, BridgeHandle } from "../src/server"

import { startBridge } from "../src/server"

let dir: string
let handle: BridgeHandle
const token = "joins-test-admin-token"
const events: Array<BridgeEvent> = []
/** What the stand-in for the OS lookup answers, by the caller's port. */
let answer: (peerPort: number) => PeerProcess | undefined = () => undefined
const lookups: Array<number> = []

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(10)
  expect(check()).toBe(true)
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "figjam-bridge-joins-"))
  await mkdir(path.join(dir, "figjam"), { recursive: true })
  await writeFile(path.join(dir, "figjam", "pairing-token"), `${token}\n`, {
    mode: 0o600,
  })
  handle = await startBridge({
    port: 0,
    dataDir: dir,
    onEvent: (event) => {
      events.push(event)
    },
    identifyPeer: (peerPort) => {
      lookups.push(peerPort)
      return Promise.resolve(answer(peerPort))
    },
  })
})

afterEach(() => {
  setSystemTime()
})

afterAll(async () => {
  await handle.stop()
  await rm(dir, { recursive: true, force: true })
})

const joined = () =>
  events.filter(
    (e): e is Extract<BridgeEvent, { type: "agent-joined" }> =>
      e.type === "agent-joined",
  )

async function call(agent?: string): Promise<void> {
  // A new connection each time: its own source port.
  const res = await fetch(`http://127.0.0.1:${handle.port}/tools`, {
    headers: {
      authorization: `Bearer ${token}`,
      connection: "close",
      ...(agent ? { "x-agent": agent } : {}),
    },
  })
  await res.text()
}

describe("panel joins", () => {
  test("an approval says so; a reconnect with the token says token", async () => {
    let issued: string | undefined
    const open = (hello: Record<string, unknown>) => {
      const panel = new WebSocket(`ws://127.0.0.1:${handle.port}/plugin`, [
        handle.relayKey,
      ])
      panel.addEventListener("open", () =>
        panel.send(
          JSON.stringify({
            type: "hello",
            session: "zesty-penguin",
            board: { name: "Roadmap Q1", boardId: "b1", fileKey: "kb1" },
            plugin: { version: "test" },
            tools: [],
            ...hello,
          }),
        ),
      )
      panel.addEventListener("message", (event) => {
        const msg = JSON.parse(String(event.data)) as {
          type: string
          token?: string
        }
        if (msg.type === "paired" && msg.token) issued = msg.token
      })
      return panel
    }
    const first = open({})
    await until(() => handle.status().pending.length === 1)
    expect((await handle.approve("zesty-penguin")).ok).toBe(true)
    await until(() => issued !== undefined)
    const connected = () =>
      events.filter(
        (e): e is Extract<BridgeEvent, { type: "board-connected" }> =>
          e.type === "board-connected",
      )
    await until(() => connected().length === 1)
    expect(connected()[0]).toEqual({
      type: "board-connected",
      name: "zesty-penguin",
      board: "Roadmap Q1",
      via: "approval",
    })
    first.close()
    await until(() => handle.status().boards.length === 0)

    const again = open({ token: issued })
    await until(() => connected().length === 2)
    expect(connected()[1]).toMatchObject({
      name: "zesty-penguin",
      board: "Roadmap Q1",
      via: "token",
    })
    // Nothing secret leaves with the event.
    expect(JSON.stringify(events)).not.toContain(issued as string)
    expect(JSON.stringify(events)).not.toContain(handle.relayKey)
    again.close()
  })
})

describe("agent joins", () => {
  const claude: PeerProcess = {
    label: "Claude Code",
    chain: ["bun", "claude", "zsh"],
    sessionKey: "Claude Code:400",
  }

  test("a verified agent's first call raises one event, later calls none", async () => {
    answer = () => claude
    await call("my-script")
    await until(() => joined().length === 1)
    expect(joined()[0]).toEqual({
      type: "agent-joined",
      process: "Claude Code",
      chain: ["bun", "claude", "zsh"],
      agent: "my-script",
    })
    // Four more calls, each on its own connection and port: the same session.
    for (let i = 0; i < 4; i++) await call("my-script")
    await Bun.sleep(50)
    expect(joined()).toHaveLength(1)
    expect(new Set(lookups).size).toBeGreaterThan(1)
  })

  test("a different process is a different session", async () => {
    answer = () => ({
      label: "Codex",
      chain: ["node", "codex"],
      sessionKey: "Codex:650",
    })
    await call()
    await until(() => joined().length === 2)
    expect(joined()[1]).toMatchObject({ process: "Codex" })
    // No self-reported name: none is invented.
    expect(joined()[1]).not.toHaveProperty("agent")
  })

  test("an unidentified caller is announced without the name it gave itself", async () => {
    answer = () => undefined
    await call("totally-claude")
    await until(() => joined().length === 3)
    expect(joined()[2]).toEqual({ type: "agent-joined" })
    expect(JSON.stringify(joined()[2])).not.toContain("totally-claude")
    // The same unidentified name again is the same session.
    await call("totally-claude")
    await Bun.sleep(50)
    expect(joined()).toHaveLength(3)
  })

  test("a session that went quiet for half an hour starts a new one", async () => {
    answer = () => claude
    setSystemTime(Date.now() + 31 * 60_000)
    await call()
    await until(() => joined().length === 4)
    expect(joined()[3]).toMatchObject({ process: "Claude Code" })
  })

  test("the pairing routes and unauthenticated calls raise nothing", async () => {
    const before = joined().length
    answer = () => ({ label: "Other", chain: ["x"], sessionKey: "x:1" })
    await fetch(`http://127.0.0.1:${handle.port}/pair`, {
      headers: { authorization: `Bearer ${token}`, connection: "close" },
    })
    await fetch(`http://127.0.0.1:${handle.port}/tools`, {
      headers: { authorization: "Bearer wrong", connection: "close" },
    })
    await Bun.sleep(80)
    expect(joined()).toHaveLength(before)
  })
})
