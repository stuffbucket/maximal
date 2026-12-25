// The bridge's data directory, resolved as the core's resolveAppDir does: MAXIMAL_CONFIG_DIR, then
// %APPDATA% (Windows), then ~/.local/share.
import { afterEach, describe, expect, test } from "bun:test"
import os from "node:os"
import path from "node:path"

import { dataDir, pairingTokenPath } from "../src/data-dir"

const ENV_KEYS = ["MAXIMAL_CONFIG_DIR", "APPDATA", "XDG_DATA_HOME"] as const
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
const unset = (k: string) => Reflect.deleteProperty(process.env, k)

afterEach(() => {
  for (const k of ENV_KEYS) {
    const v = savedEnv[k]
    if (v === undefined) unset(k)
    else process.env[k] = v
  }
})

describe("dataDir", () => {
  test("MAXIMAL_CONFIG_DIR wins", () => {
    process.env.MAXIMAL_CONFIG_DIR = "/m"
    process.env.APPDATA = "/a"
    expect(dataDir()).toBe("/m")
    expect(pairingTokenPath()).toBe(path.join("/m", "figjam", "pairing-token"))
  })

  test("falls back to the platform folder, ignoring XDG_DATA_HOME as the core does", () => {
    for (const k of ENV_KEYS) unset(k)
    process.env.MAXIMAL_CONFIG_DIR = " " // blank counts as unset
    process.env.XDG_DATA_HOME = "/x"
    const expected =
      process.platform === "win32" ?
        path.join(os.homedir(), "AppData", "Roaming", "maximal")
      : path.join(os.homedir(), ".local", "share", "maximal")
    expect(dataDir()).toBe(expected)
  })

  test("uses %APPDATA% on Windows", () => {
    if (process.platform !== "win32") return
    for (const k of ENV_KEYS) unset(k)
    process.env.APPDATA = "/a"
    expect(dataDir()).toBe(path.join("/a", "maximal"))
  })
})
