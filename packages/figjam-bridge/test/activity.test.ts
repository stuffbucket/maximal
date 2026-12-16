// Tool use through the bridge is reported as counts, times and the tool's
// name, never its input: events on start and end, and `status().activity`.
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { BridgeEvent, BridgeHandle } from "../src/server"

import { startBridge } from "../src/server"

let dir: string
let handle: BridgeHandle
let ws: WebSocket
let token: string
const events: Array<BridgeEvent> = []
/** Tool messages the fake panel received, each answered by `answer(id)`. */
const received: Array<{ id: string; name: string }> = []

/** The fake panel finishes the tool call it was sent under `id`. */
function answer(id: string, panel = ws): void {
  panel.send(JSON.stringify({ type: "tool-result", id, ok: true, result: {} }))
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(10)
  expect(check()).toBe(true)
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "figjam-bridge-activity-"))
  // The bridge keeps an admin token that is already on disk, so the test picks
  // its own instead of reading the generated one back.
  token = "activity-test-admin-token"
  await mkdir(path.join(dir, "figjam"), { recursive: true })
  await writeFile(path.join(dir, "figjam", "pairing-token"), `${token}\n`, {
    mode: 0o600,
  })
  handle = await startBridge({
    port: 0,
    timeoutMs: 500,
    dataDir: dir,
    onEvent: (event) => {
      events.push(event)
    },
  })
  ws = await connectPanel("activity-panel")
})

async function connectPanel(
  session: string,
  priorToolId?: string,
): Promise<WebSocket> {
  const panel = new WebSocket(`ws://127.0.0.1:${handle.port}/plugin`, [
    handle.relayKey,
  ])
  panel.addEventListener("open", () => {
    panel.send(
      JSON.stringify({
        type: "hello",
        session,
        priorToolId,
        board: { name: "Activity board", boardId: "act1", fileKey: "kact1" },
        plugin: { version: "test" },
        tools: [],
      }),
    )
  })
  panel.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as {
      type: string
      id?: string
      name?: string
    }
    if (message.type !== "tool" || !message.id || !message.name) return
    const { id, name } = message
    received.push({ id, name })
  })
  await until(() => handle.status().pending.length === 1)
  expect((await handle.approve(session)).ok).toBe(true)
  await until(() => handle.status().boards.some((b) => b.id === session))
  return panel
}

function post(route: string, body: object): Promise<Response> {
  return fetch(`http://127.0.0.1:${handle.port}/${route}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

const write = () => post("tool", { name: "create_shape" })

async function roundTrip(name: string, panel: WebSocket): Promise<number> {
  const offset = received.length
  const call = post("tool", { name })
  await until(() => received.length === offset + 1)
  answer(received[offset].id, panel)
  return (await call).status
}

afterAll(async () => {
  ws.close()
  await handle.stop()
  await rm(dir, { recursive: true, force: true })
})

describe("bridge tool activity", () => {
  test("starts with none", () => {
    expect(handle.status().activity).toEqual({
      inFlight: 0,
      startedAtMs: null,
      expiresAtMs: null,
      lastActivityAtMs: null,
      lastTool: null,
    })
  })

  test("a call in flight is counted with its name, and its input is not kept", async () => {
    const call = fetch(`http://127.0.0.1:${handle.port}/tool`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: "get_board",
        input: { note: "do-not-keep-this" },
      }),
    })
    await until(() => received.length === 1)
    const running = handle.status().activity
    expect(running.inFlight).toBe(1)
    expect(running.lastTool).toBe("get_board")
    expect(running.startedAtMs).toBeNumber()
    expect(JSON.stringify(running)).not.toContain("do-not-keep-this")
    expect(events).toContainEqual({
      type: "tool-started",
      name: "get_board",
      board: "activity-panel",
    })

    answer(received[0].id)
    expect((await call).status).toBe(200)
    const done = handle.status().activity
    expect(done).toMatchObject({
      inFlight: 0,
      startedAtMs: null,
      lastTool: "get_board",
    })
    expect(done.lastActivityAtMs).toBeGreaterThanOrEqual(
      running.startedAtMs ?? 0,
    )
    expect(events).toContainEqual({
      type: "tool-finished",
      name: "get_board",
      board: "activity-panel",
    })
  })

  test("overlap reports the completing label and expires each stale call", async () => {
    const base = Date.now()
    const offset = received.length
    setSystemTime(new Date(base))
    try {
      const first = fetch(`http://127.0.0.1:${handle.port}/tool`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "get_first", input: {} }),
      })
      await until(() => received.length === offset + 1)

      setSystemTime(new Date(base + 4 * 60_000))
      const second = fetch(`http://127.0.0.1:${handle.port}/tool`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ name: "get_second", input: {} }),
      })
      await until(() => received.length === offset + 2)
      expect(handle.status().activity).toMatchObject({
        inFlight: 2,
        startedAtMs: base,
        expiresAtMs: base + 9 * 60_000,
        lastTool: "get_second",
      })

      answer(received[offset].id)
      expect((await first).status).toBe(200)
      expect(handle.status().activity).toMatchObject({
        inFlight: 1,
        startedAtMs: base + 4 * 60_000,
        expiresAtMs: base + 9 * 60_000,
        lastTool: "get_first",
      })

      setSystemTime(new Date(base + 9 * 60_000))
      expect(handle.status().activity).toMatchObject({
        inFlight: 0,
        startedAtMs: null,
        expiresAtMs: null,
      })
      answer(received[offset + 1].id)
      expect((await second).status).toBe(200)
    } finally {
      setSystemTime()
    }
  })

  test("reads pass a held write and a new claim blocks the waiting writer", async () => {
    const offset = received.length
    const first = post("tool", { name: "create_shape", agent: "owner" })
    await until(() => received.length === offset + 1)
    const update = { name: "update_node", input: { id: "2:1" }, agent: "other" }
    const queued = post("tool", update)
    const read = post("tool", { name: "list_pages" })
    await until(() => received.length >= offset + 2)
    expect(received[offset + 1].name).toBe("list_pages")
    answer(received[offset + 1].id)
    expect((await read).status).toBe(200)

    const claim = await post("claims", { agent: "owner", ids: ["2:1"] })
    expect(claim.status).toBe(200)
    answer(received[offset].id)
    expect((await first).status).toBe(200)
    for (const response of [await queued, await post("tool", update)]) {
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({
        code: "claimed",
        claim: { agent: "owner", ids: ["2:1"] },
      })
    }
    expect(received).toHaveLength(offset + 2)
    expect(handle.status().activity.inFlight).toBe(0)
  })

  test("a new panel on the same board interrupts the pending call and takes over", async () => {
    const offset = received.length
    const pending = post("tool", { name: "get_board" })
    await until(() => received.length === offset + 1)
    const replacement = await connectPanel("replacement-panel")
    const previous = ws
    ws = replacement
    const interrupted = await pending
    expect(interrupted.status).toBe(503)
    expect(await interrupted.json()).toMatchObject({
      board: "activity-panel",
      error: "The board reconnected from a new panel.",
    })
    await until(() => previous.readyState === WebSocket.CLOSED)
    expect(handle.status().boards.map((b) => b.id)).toEqual([
      "replacement-panel",
    ])
    expect(handle.status().activity.inFlight).toBe(0)
    const next = post("tool", { name: "get_board" })
    await until(() => received.length === offset + 2)
    answer(received[offset + 1].id)
    expect((await next).status).toBe(200)
  })

  test("a tool name is bounded", async () => {
    const long = `get_${"x".repeat(200)}`
    const offset = received.length
    const call = fetch(`http://127.0.0.1:${handle.port}/tool`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ name: long, input: {} }),
    })
    await until(() => received.length === offset + 1)
    expect(handle.status().activity.lastTool).toHaveLength(80)
    answer(received[offset].id)
    await call
  })

  test("a timed-out write blocks queued and new writes until its late reply", async () => {
    const offset = received.length
    const first = write()
    await until(() => received.length === offset + 1)
    const queued = write()
    await until(() => handle.status().activity.inFlight === 2)
    expect((await first).status).toBe(504)
    expect([409, 504]).toContain((await queued).status)
    const retry = await write()
    expect(retry.status).toBe(409)
    expect(await retry.json()).toMatchObject({
      code: "busy",
      id: received[offset].id,
    })
    expect(handle.status().activity.inFlight).toBe(0)
    expect(received.length).toBe(offset + 1)
    answer(received[offset].id)
    // A round trip on the same socket orders the retry after the late reply.
    expect(await roundTrip("list_pages", ws)).toBe(200)
    expect(await roundTrip("create_shape", ws)).toBe(200)
  })

  test("reconnecting while a timed-out tool runs keeps writes blocked until it finishes", async () => {
    const session = handle.status().boards[0].id
    const offset = received.length
    expect((await write()).status).toBe(504)
    const priorToolId = received[offset].id
    ws.close()
    await until(() => handle.status().boards.length === 0)
    const next = await connectPanel(session, priorToolId)
    const retry = await write()
    expect(retry.status).toBe(409)
    expect(await retry.json()).toMatchObject({ code: "busy", id: priorToolId })
    expect(received).toHaveLength(offset + 1)
    next.send(JSON.stringify({ type: "prior-tool", priorToolId: null }))
    // A read on the same socket orders the next write after the drain notice.
    expect(await roundTrip("list_pages", next)).toBe(200)
    expect(await roundTrip("create_shape", next)).toBe(200)
    // An actual plugin re-run on the same board has no earlier sandbox work.
    expect((await write()).status).toBe(504)
    const fresh = await connectPanel("fresh-session")
    expect(await roundTrip("create_shape", fresh)).toBe(200)
    fresh.close()
  })
})
