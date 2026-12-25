// Board selection, the late-answer log, the changes feed and the socket's
// payload limit, driven through a real bridge with fake panels.
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { BridgeHandle } from "../src/server"

import { startBridge } from "../src/server"

const token = "routing-test-admin-token"
let dir: string
let handle: BridgeHandle

interface Panel {
  ws: WebSocket
  tools: Array<string>
  send: (message: object) => void
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 300 && !check(); i++) await Bun.sleep(10)
  expect(check()).toBe(true)
}

async function connect(
  session: string,
  board: { name: string; boardId: string; fileKey: string },
): Promise<Panel> {
  const ws = new WebSocket(`ws://127.0.0.1:${handle.port}/plugin`, [
    handle.relayKey,
  ])
  const tools: Array<string> = []
  ws.addEventListener("open", () => {
    ws.send(
      JSON.stringify({
        type: "hello",
        session,
        board,
        plugin: { version: "test" },
        tools: [],
      }),
    )
  })
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data)) as {
      type: string
      id?: string
    }
    if (message.type === "tool" && message.id) tools.push(message.id)
  })
  await until(() => handle.status().pending.some((p) => p.name === session))
  await handle.approve(session)
  await until(() => handle.status().boards.some((b) => b.id === session))
  return { ws, tools, send: (message) => ws.send(JSON.stringify(message)) }
}

/** Board names as the status route reports them. */
async function boardNames(): Promise<Array<string>> {
  const response = await fetch(`http://127.0.0.1:${handle.port}/status`, {
    headers: { authorization: `Bearer ${token}` },
  })
  const status = (await response.json()) as {
    boards: Array<{ name?: string }>
  }
  return status.boards.map((b) => b.name ?? "")
}

const api = (route: string, body?: object) =>
  fetch(`http://127.0.0.1:${handle.port}/${route}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  })

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "figjam-bridge-routing-"))
  await mkdir(path.join(dir, "figjam"), { recursive: true })
  await writeFile(path.join(dir, "figjam", "pairing-token"), `${token}\n`, {
    mode: 0o600,
  })
  handle = await startBridge({ port: 0, timeoutMs: 200, dataDir: dir })
})

afterAll(async () => {
  await handle.stop()
  await rm(dir, { recursive: true, force: true })
})

describe("with several boards", () => {
  let one: Panel
  let two: Panel
  beforeAll(async () => {
    one = await connect("p-one", {
      name: "Roadmap",
      boardId: "b1",
      fileKey: "fk1",
    })
    two = await connect("p-two", {
      name: "Retro",
      boardId: "b2",
      fileKey: "fk2",
    })
  })
  afterAll(() => {
    one.ws.close()
    two.ws.close()
  })

  test("no selection is a 409 that lists the choices", async () => {
    const response = await api("tool", { name: "list_pages" })
    expect(response.status).toBe(409)
    const body = (await response.json()) as { boards: Array<{ id: string }> }
    expect(body.boards.map((b) => b.id).sort()).toEqual(["p-one", "p-two"])
  })

  test("a board is picked by id, board id, file key or name", async () => {
    for (const [selector, panel] of [
      ["p-two", two],
      ["b1", one],
      ["fk2", two],
      ["roadmap", one],
    ] as const) {
      const offset = panel.tools.length
      const call = api("tool", { name: "list_pages", board: selector })
      await until(() => panel.tools.length === offset + 1)
      panel.send({
        type: "tool-result",
        id: panel.tools[offset],
        ok: true,
        result: {},
      })
      expect((await call).status).toBe(200)
    }
    expect(
      (await api("tool", { name: "list_pages", board: "nope" })).status,
    ).toBe(404)
  })

  test("a board message updates the name shown in status and used to pick", async () => {
    one.send({
      type: "board",
      board: { name: "Roadmap v2", boardId: "b1", fileKey: "fk1" },
    })
    for (let i = 0; i < 300; i++) {
      if ((await boardNames()).includes("Roadmap v2")) break
      await Bun.sleep(10)
    }
    expect(await boardNames()).toContain("Roadmap v2")
    const offset = one.tools.length
    const call = api("tool", { name: "list_pages", board: "Roadmap v2" })
    await until(() => one.tools.length === offset + 1)
    one.send({ type: "tool-result", id: one.tools[offset], ok: true })
    expect((await call).status).toBe(200)
  })
})

describe("late answers", () => {
  test("an answer after the timeout resolves nothing and is logged", async () => {
    const panel = await connect("p-late", {
      name: "Late",
      boardId: "b3",
      fileKey: "fk3",
    })
    const log = spyOn(console, "log")
    try {
      const call = api("tool", { name: "create_shape", board: "p-late" })
      await until(() => panel.tools.length === 1)
      expect((await call).status).toBe(504)
      panel.send({ type: "tool-result", id: panel.tools[0], ok: true })
      await until(() =>
        log.mock.calls.some((c) =>
          new RegExp(`late tool-result ${panel.tools[0]} after \\d+ ms`).test(
            String(c[0]),
          ),
        ),
      )
      await until(() => handle.status().activity.inFlight === 0)
    } finally {
      log.mockRestore()
      panel.ws.close()
    }
  })
})

const changes = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ type: "add", id: `n${from + i}` }))

const read = async (query: string) =>
  (await (await api(`changes?board=p-feed&${query}`)).json()) as {
    seq: number
    latest: number
    more: boolean
    truncated: boolean
    changes: Array<{ seq: number }>
  }

describe("the changes feed", () => {
  test("numbers changes, pages with since and limit, and keeps the newest", async () => {
    const panel = await connect("p-feed", {
      name: "Feed",
      boardId: "b4",
      fileKey: "fk4",
    })
    panel.send({ type: "changes", changes: changes(5) })
    await until(() => handle.status().boards.some((b) => b.changesSeq === 5))
    const all = await read("")
    expect(all.changes.map((c) => c.seq)).toEqual([1, 2, 3, 4, 5])
    expect(all.latest).toBe(5)
    const page = await read("since=1&limit=2")
    expect(page.changes.map((c) => c.seq)).toEqual([2, 3])
    expect(page).toMatchObject({ more: true, seq: 3, truncated: false })
    expect((await read("since=5")).changes).toEqual([])
    // Past the 5,000 cap the oldest fall off and a stale reader is told.
    for (let sent = 5; sent < 5_010; sent += 1_000) {
      panel.send({ type: "changes", changes: changes(1_000, sent) })
    }
    await until(() => handle.status().boards.some((b) => b.changesSeq >= 6_005))
    const stale = await read("since=0&limit=10")
    expect(stale.truncated).toBe(true)
    expect(stale.latest).toBe(6_005)
    expect(stale.changes[0].seq).toBe(1_006)
    panel.ws.close()
  })
})

describe("the socket", () => {
  test("a message over 64 MiB closes that socket and leaves the bridge serving", async () => {
    const panel = await connect("p-big", {
      name: "Big",
      boardId: "b5",
      fileKey: "fk5",
    })
    const closed = new Promise<number>((resolve) => {
      panel.ws.addEventListener("close", (event) => {
        resolve(event.code)
      })
    })
    panel.ws.send("x".repeat(64 * 1024 * 1024 + 1))
    // 1009 (too big) or 1006 (dropped), depending on who notices first.
    expect([1006, 1009]).toContain(await closed)
    await until(() => !handle.status().boards.some((b) => b.id === "p-big"))
    expect((await api("status")).status).toBe(200)
  })
})
