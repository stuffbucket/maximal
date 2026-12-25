// The bridge pings each panel with a deadline, reports last-seen and latency
// in status, and says in a timeout whether the panel itself still answers.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { BridgeHandle } from "../src/server"

import { startBridge } from "../src/server"

const token = "liveness-test-admin-token"
let dir: string
let handle: BridgeHandle
let panel: WebSocket
const pings: Array<string> = []
const tools: Array<string> = []
/** When false the fake panel ignores pings, like a throttled window. */
let answering = true

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !check(); i++) await Bun.sleep(10)
  expect(check()).toBe(true)
}

const board = () => handle.status().boards[0]

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "figjam-bridge-liveness-"))
  await mkdir(path.join(dir, "figjam"), { recursive: true })
  await writeFile(path.join(dir, "figjam", "pairing-token"), `${token}\n`, {
    mode: 0o600,
  })
  handle = await startBridge({
    port: 0,
    timeoutMs: 400,
    pingMs: 50,
    pingTimeoutMs: 150,
    dataDir: dir,
  })
  panel = new WebSocket(`ws://127.0.0.1:${handle.port}/plugin`, [
    handle.relayKey,
  ])
  panel.addEventListener("open", () => {
    panel.send(
      JSON.stringify({
        type: "hello",
        session: "live-panel",
        board: { name: "Live board", boardId: "liv1", fileKey: "kliv1" },
        plugin: { version: "test" },
        tools: [],
      }),
    )
  })
  panel.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as {
      type: string
      id?: string
    }
    if (message.type === "tool" && message.id) tools.push(message.id)
    if (message.type !== "ping" || !message.id) return
    pings.push(message.id)
    if (answering) panel.send(JSON.stringify({ type: "pong", id: message.id }))
  })
  await until(() => handle.status().pending.length === 1)
  await handle.approve("live-panel")
  await until(() => handle.status().boards.length === 1)
})

afterAll(async () => {
  panel.close()
  await handle.stop()
  await rm(dir, { recursive: true, force: true })
})

const call = () =>
  fetch(`http://127.0.0.1:${handle.port}/tool`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: "get_board" }),
  })

test("status shows the last ping's latency and that the panel is responsive", async () => {
  await until(() => typeof board().pingLatencyMs === "number")
  expect(board().responsive).toBe(true)
  expect(Date.now() - Date.parse(board().lastSeenAt)).toBeLessThan(1_000)
})

test("a panel that stops answering is marked unresponsive, and the timeout says so", async () => {
  answering = false
  await until(() => !board().responsive)
  const sent = pings.length
  // One probe waits for its pong; the bridge doesn't pile up more.
  await Bun.sleep(200)
  expect(pings.length).toBe(sent)
  const pending = call()
  await until(() => tools.length === 1)
  const response = await pending
  expect(response.status).toBe(504)
  expect(((await response.json()) as { error: string }).error).toMatch(
    /isn't answering pings.*Bring FigJam to the front/,
  )
})

test("an answered ping brings the panel back, and a timeout then blames the tool", async () => {
  answering = true
  panel.send(JSON.stringify({ type: "pong", id: pings.at(-1) }))
  await until(() => board().responsive)
  const pending = call()
  await until(() => tools.length === 2)
  const response = await pending
  expect(response.status).toBe(504)
  expect(((await response.json()) as { error: string }).error).toMatch(
    /still answering pings, so the tool itself is still running/,
  )
})
