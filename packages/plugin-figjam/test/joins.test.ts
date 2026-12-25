/**
 * An agent's first call over the HTTP API raises one notice naming the process
 * the bridge found behind the socket. What the agent calls itself is shown only
 * beside that process, and a caller nobody could identify is announced
 * without a name. The OS lookup is replaced by a stand-in.
 */
import type { PluginNotice } from "@stuffbucket/maximal-plugin-sdk"

import { loadPlugin, waitFor } from "@stuffbucket/maximal-plugin-sdk/testing"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { FigjamPluginOptions } from "../src/index"

import { createFigjamPlugin } from "../src/index"

const TOKEN = "joins-test-admin-token"

let root: string
let port: number
const cleanups: Array<() => Promise<void> | void> = []

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "figjam-plugin-joins-"))
  const probe = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  })
  ;({ port } = probe)
  probe.stop(true)
  await mkdir(path.join(root, "data", "figjam"), { recursive: true })
  await writeFile(
    path.join(root, "data", "figjam", "pairing-token"),
    `${TOKEN}\n`,
    { mode: 0o600 },
  )
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  await rm(root, { recursive: true, force: true })
})

async function start(identifyPeer: FigjamPluginOptions["identifyPeer"]) {
  const loaded = await loadPlugin(
    createFigjamPlugin({ dataDir: path.join(root, "data"), identifyPeer }),
    { port },
    { storageDir: path.join(root, "plugins") },
  )
  cleanups.push(() => loaded.dispose())
  await waitFor(() => loaded.status()?.code === "plugin-not-built")
  await loaded.runAction("setup")
  await waitFor(() => loaded.status()?.code === "ready")
  return loaded
}

async function callBridge(agent?: string): Promise<void> {
  const res = await fetch(`http://127.0.0.1:${port}/tools`, {
    headers: {
      authorization: `Bearer ${TOKEN}`,
      connection: "close",
      ...(agent === undefined ? {} : { "x-agent": agent }),
    },
  })
  await res.text()
}

const notices = (loaded: Awaited<ReturnType<typeof start>>) =>
  loaded.testbed.events
    .filter((event) => event.type === "notice")
    .map((event) => event.notice as PluginNotice)
    .filter((notice) => notice.code.startsWith("figjam-agent-"))

describe("FigJam plugin: agent joins", () => {
  test("a verified agent is named once, with its own name only as a claim", async () => {
    const loaded = await start(() =>
      Promise.resolve({
        label: "Claude Code",
        chain: ["bun", "claude"],
        sessionKey: "Claude Code:400",
      }),
    )
    await callBridge("review-bot")
    await waitFor(() => notices(loaded).length === 1)
    expect(notices(loaded)[0]).toEqual({
      code: "figjam-agent-joined",
      message:
        'Claude Code joined the FigJam bridge, calling itself "review-bot".',
      params: { process: "Claude Code", agent: "review-bot" },
    })
    // A chatty agent: more calls, still one notification.
    for (let i = 0; i < 5; i++) await callBridge("review-bot")
    await Bun.sleep(100)
    expect(notices(loaded)).toHaveLength(1)
  })

  test("the default name an agent gives is not shown", async () => {
    const loaded = await start(() =>
      Promise.resolve({
        label: "figjam CLI (Terminal)",
        chain: ["bun", "zsh", "Terminal"],
        sessionKey: "figjam-cli:200",
      }),
    )
    await callBridge("cli")
    await waitFor(() => notices(loaded).length === 1)
    expect(notices(loaded)[0]?.params).toEqual({
      process: "figjam CLI (Terminal)",
    })
  })

  test("an agent that can't be identified is announced without its name", async () => {
    const loaded = await start(() => Promise.resolve(undefined))
    await callBridge("i-am-claude")
    await waitFor(() => notices(loaded).length === 1)
    expect(notices(loaded)[0]).toEqual({
      code: "figjam-agent-unidentified",
      message:
        "A program on this computer joined the FigJam bridge, and Maximal couldn't tell which one.",
    })
    expect(JSON.stringify(notices(loaded))).not.toContain("i-am-claude")
  })
})
