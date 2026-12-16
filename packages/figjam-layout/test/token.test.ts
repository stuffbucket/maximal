// Which bridge token the layout tools use: only an opted-in one, read from the bridge's data dir.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { bridgeToken } from "../src/token"

const ENV_KEYS = [
  "MAXIMAL_FIGJAM_TOKEN",
  "MAXIMAL_FIGJAM_USE_PAIRING_TOKEN",
  "FIGJAM_TOKEN",
  "FIGJAM_USE_PAIRING_TOKEN",
  "MAXIMAL_CONFIG_DIR",
  "COPILOT_API_HOME",
  "XDG_DATA_HOME",
  "APPDATA",
] as const
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
const unset = (k: string) => Reflect.deleteProperty(process.env, k)

const home = mkdtempSync(join(tmpdir(), "figjam-layout-token-"))
const legacyHome = mkdtempSync(join(tmpdir(), "figjam-layout-legacy-"))

function writeToken(dir: string, value: string) {
  mkdirSync(join(dir, "figjam"), { recursive: true })
  writeFileSync(join(dir, "figjam", "pairing-token"), value)
}

beforeAll(() => {
  for (const k of ENV_KEYS) unset(k)
  process.env.MAXIMAL_CONFIG_DIR = home
})

afterEach(() => {
  for (const k of ENV_KEYS) unset(k)
  process.env.MAXIMAL_CONFIG_DIR = home
})

afterAll(() => {
  rmSync(home, { recursive: true, force: true })
  rmSync(legacyHome, { recursive: true, force: true })
  for (const k of ENV_KEYS) {
    const v = savedEnv[k]
    if (v === undefined) unset(k)
    else process.env[k] = v
  }
})

describe("bridgeToken", () => {
  test("uses MAXIMAL_FIGJAM_TOKEN when it is set", () => {
    writeToken(home, "from-file\n")
    process.env.MAXIMAL_FIGJAM_TOKEN = "t0k"
    process.env.MAXIMAL_FIGJAM_USE_PAIRING_TOKEN = "1"
    expect(bridgeToken()).toBe("t0k")
  })

  test("is undefined without an opt-in, even when the token file exists", () => {
    writeToken(home, "from-file\n")
    expect(bridgeToken()).toBeUndefined()
  })

  test("reads the trimmed token file when opted in", () => {
    writeToken(home, "from-file\n")
    process.env.MAXIMAL_FIGJAM_USE_PAIRING_TOKEN = "1"
    expect(bridgeToken()).toBe("from-file")
  })

  test("is undefined when opted in but there is no token file", () => {
    process.env.MAXIMAL_CONFIG_DIR = join(home, "empty")
    process.env.MAXIMAL_FIGJAM_USE_PAIRING_TOKEN = "1"
    expect(bridgeToken()).toBeUndefined()
  })

  test("still honours the deprecated FIGJAM_TOKEN, FIGJAM_USE_PAIRING_TOKEN and COPILOT_API_HOME", () => {
    process.env.FIGJAM_TOKEN = "old-t0k"
    expect(bridgeToken()).toBe("old-t0k")
    unset("FIGJAM_TOKEN")

    writeToken(legacyHome, "from-legacy\n")
    unset("MAXIMAL_CONFIG_DIR")
    process.env.COPILOT_API_HOME = legacyHome
    process.env.FIGJAM_USE_PAIRING_TOKEN = "1"
    expect(bridgeToken()).toBe("from-legacy")
  })

  test("follows the bridge's data dir: MAXIMAL_CONFIG_DIR beats COPILOT_API_HOME", () => {
    writeToken(home, "from-new\n")
    writeToken(legacyHome, "from-legacy\n")
    process.env.COPILOT_API_HOME = legacyHome
    process.env.MAXIMAL_FIGJAM_USE_PAIRING_TOKEN = "1"
    expect(bridgeToken()).toBe("from-new")
  })
})
