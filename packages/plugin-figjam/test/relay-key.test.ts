/**
 * The relay key lives as long as the Maximal profile, not one process or one
 * plugin generation: a restart reuses the key on disk, and a plugin inventory
 * or settings reload starts a new generation process that must stamp the same
 * key, so an open Figma panel keeps (re)connecting.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { FIGMA_PLUGIN_DIR } from "../src/index"
import {
  FIGJAM_RELAY_KEY_ENV,
  generationRelayKey,
  initializeFigjamRelayKey,
  relayKeyPath,
} from "../src/relay-key"

const KEY = /^[\w-]{43}$/
const GENERATION = path.join(import.meta.dir, "fixtures", "generation.ts")

let root: string

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "figjam-relay-key-"))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function freePort(): number {
  const probe = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  })
  const { port } = probe
  probe.stop(true)
  return port
}

/** Run one generation process with `env` and return the key it stamped. */
async function runGeneration(
  env: Record<string, string | undefined>,
  port: number,
): Promise<string> {
  const child = Bun.spawn(
    [
      process.execPath,
      GENERATION,
      path.join(root, "plugins"),
      path.join(root, "data"),
      String(port),
    ],
    { env, stdout: "pipe", stderr: "pipe" },
  )
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  expect(code, `${out}${err}`).toBe(0)
  return out.trim().split("\n").at(-1) ?? ""
}

describe("relay key lifetime", () => {
  test("the owning process replaces an inherited key with the profile's persisted one", async () => {
    const dataDir = path.join(root, "data")
    const env: Record<string, string | undefined> = {
      [FIGJAM_RELAY_KEY_ENV]: "inherited",
    }
    const first = initializeFigjamRelayKey(env, { dataDir })
    expect(first).toMatch(KEY)
    expect(env[FIGJAM_RELAY_KEY_ENV]).toBe(first)
    expect((await readFile(relayKeyPath(dataDir), "utf8")).trim()).toBe(first)
    if (process.platform !== "win32") {
      expect((await stat(relayKeyPath(dataDir))).mode & 0o777).toBe(0o600)
    }

    // A restart: a new process environment, same profile, same key.
    const restarted: Record<string, string | undefined> = {
      [FIGJAM_RELAY_KEY_ENV]: "inherited",
    }
    expect(initializeFigjamRelayKey(restarted, { dataDir })).toBe(first)
    expect(restarted[FIGJAM_RELAY_KEY_ENV]).toBe(first)
  })

  test("the default profile folder is MAXIMAL_CONFIG_DIR, or the deprecated COPILOT_API_HOME", () => {
    const saved = {
      MAXIMAL_CONFIG_DIR: process.env.MAXIMAL_CONFIG_DIR,
      COPILOT_API_HOME: process.env.COPILOT_API_HOME,
    }
    try {
      process.env.MAXIMAL_CONFIG_DIR = path.join(root, "new")
      process.env.COPILOT_API_HOME = path.join(root, "old")
      expect(relayKeyPath()).toBe(path.join(root, "new", "figjam", "relay-key"))
      Reflect.deleteProperty(process.env, "MAXIMAL_CONFIG_DIR")
      expect(relayKeyPath()).toBe(path.join(root, "old", "figjam", "relay-key"))
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) Reflect.deleteProperty(process.env, k)
        else process.env[k] = v
      }
    }
  })

  test("each profile has its own key", () => {
    const a = initializeFigjamRelayKey({}, { dataDir: path.join(root, "a") })
    const b = initializeFigjamRelayKey({}, { dataDir: path.join(root, "b") })
    expect(a).toMatch(KEY)
    expect(b).toMatch(KEY)
    expect(b).not.toBe(a)
  })

  test("a malformed key file is replaced", async () => {
    const dataDir = path.join(root, "data")
    const first = initializeFigjamRelayKey({}, { dataDir })
    await writeFile(relayKeyPath(dataDir), "not a key\n")
    const replaced = initializeFigjamRelayKey({}, { dataDir })
    expect(replaced).toMatch(KEY)
    expect(replaced).not.toBe(first)
    expect((await readFile(relayKeyPath(dataDir), "utf8")).trim()).toBe(
      replaced,
    )
  })

  test("an unwritable data dir falls back to a key for this process and says why", async () => {
    // A file where the data directory should be: nothing can be created in it.
    const blocked = path.join(root, "blocked")
    await writeFile(blocked, "")
    const errors: Array<unknown> = []
    const env: Record<string, string | undefined> = {}
    const key = initializeFigjamRelayKey(env, {
      dataDir: blocked,
      onError: (error) => errors.push(error),
    })
    expect(key).toMatch(KEY)
    expect(env[FIGJAM_RELAY_KEY_ENV]).toBe(key)
    expect(errors).toHaveLength(1)
  })

  test("a generation uses the inherited key, or its own when none or a malformed one is inherited", () => {
    const env: Record<string, string | undefined> = {}
    const parent = initializeFigjamRelayKey(env, {
      dataDir: path.join(root, "data"),
    })
    expect(generationRelayKey(env)).toBe(parent)
    for (const inherited of [undefined, "", "short", `${parent}x`]) {
      const own = generationRelayKey({ [FIGJAM_RELAY_KEY_ENV]: inherited })
      expect(own).toMatch(KEY)
      expect(own).not.toBe(parent)
    }
  })

  test("a reload (a new generation process) keeps the parent's key and the plugin it wrote", async () => {
    const env: Record<string, string | undefined> = { ...process.env }
    const parent = initializeFigjamRelayKey(env, {
      dataDir: path.join(root, "data"),
    })
    const port = freePort()

    const first = await runGeneration(env, port)
    const uiPath = path.join(
      root,
      "plugins",
      "figjam",
      FIGMA_PLUGIN_DIR,
      "ui.html",
    )
    const written = await readFile(uiPath, "utf8")
    const second = await runGeneration(env, port)

    expect(first).toBe(parent)
    expect(second).toBe(parent)
    expect(await readFile(uiPath, "utf8")).toBe(written)
  }, 30_000)

  test("without the parent's key each generation makes its own (why the parent sets one)", async () => {
    const env: Record<string, string | undefined> = {
      ...process.env,
      [FIGJAM_RELAY_KEY_ENV]: undefined,
    }
    const port = freePort()
    const first = await runGeneration(env, port)
    const second = await runGeneration(env, port)
    expect(first).toMatch(KEY)
    expect(second).toMatch(KEY)
    expect(second).not.toBe(first)
  }, 30_000)
})
