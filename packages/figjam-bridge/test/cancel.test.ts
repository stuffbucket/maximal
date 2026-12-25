// A timeout on a call the plugin already has asks the plugin to cancel it.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { BridgeHandle } from "../src/server"

import { startBridge } from "../src/server"

const token = "cancel-test-admin-token"
let dir: string
let handle: BridgeHandle
let panel: WebSocket
const tools: Array<string> = []
const cancelled: Array<string> = []

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(10)
  expect(check()).toBe(true)
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "figjam-bridge-cancel-"))
  await mkdir(path.join(dir, "figjam"), { recursive: true })
  await writeFile(path.join(dir, "figjam", "pairing-token"), `${token}\n`, {
    mode: 0o600,
  })
  handle = await startBridge({ port: 0, timeoutMs: 300, dataDir: dir })
  panel = new WebSocket(`ws://127.0.0.1:${handle.port}/plugin`, [
    handle.relayKey,
  ])
  panel.addEventListener("open", () => {
    panel.send(
      JSON.stringify({
        type: "hello",
        session: "cancel-panel",
        board: { name: "Cancel board", boardId: "can1", fileKey: "kcan1" },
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
    if (message.type === "cancel" && message.id) cancelled.push(message.id)
  })
  await until(() => handle.status().pending.length === 1)
  await handle.approve("cancel-panel")
  await until(() => handle.status().boards.length === 1)
})

afterAll(async () => {
  panel.close()
  await handle.stop()
  await rm(dir, { recursive: true, force: true })
})

const write = () =>
  fetch(`http://127.0.0.1:${handle.port}/tool`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: "create_shape" }),
  })

test("a timeout cancels the sent call, not a queued one, and the block holds until the reply", async () => {
  const first = write()
  await until(() => tools.length === 1)
  const queued = write()
  await until(() => handle.status().activity.inFlight === 2)
  expect((await first).status).toBe(504)
  await until(() => cancelled.length === 1)
  expect(cancelled).toEqual([tools[0]])
  expect([409, 504]).toContain((await queued).status)
  // The queued call never left the bridge, so there is nothing to cancel.
  expect(cancelled).toHaveLength(1)
  expect(tools).toHaveLength(1)
  const retry = await write()
  expect(retry.status).toBe(409)
  expect(await retry.json()).toMatchObject({ code: "busy", id: tools[0] })
  panel.send(
    JSON.stringify({
      type: "tool-result",
      id: tools[0],
      ok: false,
      code: "cancelled",
    }),
  )
  await until(() => handle.status().activity.inFlight === 0)
  const next = write()
  await until(() => tools.length === 2)
  panel.send(JSON.stringify({ type: "tool-result", id: tools[1], ok: true }))
  expect((await next).status).toBe(200)
})
