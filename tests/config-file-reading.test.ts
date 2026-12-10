/**
 * Reading config.json as people save it: with a UTF-8 byte order mark
 * (Notepad, PowerShell 5's `Set-Content -Encoding utf8`), or broken. A file
 * Maximal can't read is never written over.
 */
import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"

import {
  ConfigUnreadableError,
  getConfig,
  mergeConfigWithDefaults,
  reloadConfig,
  writeConfig,
} from "~/lib/config/config"
import { __resetNotifyUserForTests } from "~/lib/notify/notify-user"
import { parseJsonText } from "~/lib/platform/json-text"
import { PATHS } from "~/lib/platform/paths"
import { takePluginNotices } from "~/lib/plugins/notices"
import { state } from "~/lib/runtime-state/state"
import { noticeUnreadableConfig } from "~/lib/start/run-server"

/** A UTF-8 byte order mark, as the first character of a file. */
const BOM = String.fromCodePoint(0xfe_ff)

const original = getConfig()

afterEach(() => {
  // Put back a readable file first, so the guard lets the restore through.
  fs.writeFileSync(PATHS.CONFIG_PATH, "{}\n")
  reloadConfig()
  writeConfig(original)
})

describe("config.json with a byte order mark", () => {
  test("is read, not replaced by the defaults", () => {
    fs.writeFileSync(
      PATHS.CONFIG_PATH,
      `${BOM}${JSON.stringify({ smallModel: "bom-model", checkUpdates: false })}`,
    )
    const config = reloadConfig()
    expect(config.smallModel).toBe("bom-model")
    expect(config.checkUpdates).toBe(false)
  })

  test("parseJsonText drops only a leading byte order mark", () => {
    expect(parseJsonText(`${BOM}{"a":1}`)).toEqual({ a: 1 })
    expect(parseJsonText(`{"a":"${BOM}"}`)).toEqual({ a: BOM })
  })
})

describe("a config.json that isn't valid JSON", () => {
  const broken = '{ "smallModel": "mine", '

  test("runs on the defaults and refuses to write over the file", () => {
    fs.writeFileSync(PATHS.CONFIG_PATH, broken)
    expect(reloadConfig().smallModel).not.toBe("mine")

    expect(() => writeConfig({ smallModel: "other" })).toThrow(
      ConfigUnreadableError,
    )
    mergeConfigWithDefaults()
    expect(fs.readFileSync(PATHS.CONFIG_PATH, "utf8")).toBe(broken)
  })

  test("tells the person at boot, landing on Open Config", () => {
    const shellKey = state.shellApiKey
    state.shellApiKey = "config-file-reading-shell"
    __resetNotifyUserForTests()
    takePluginNotices()
    try {
      fs.writeFileSync(PATHS.CONFIG_PATH, broken)
      mergeConfigWithDefaults()
      noticeUnreadableConfig()
      const notices = takePluginNotices()
      expect(notices).toHaveLength(1)
      expect(notices[0]).toMatchObject({
        code: "config-unreadable",
        params: {},
        target: { surface: "settings", path: "diagnostics", focus: "config" },
      })

      fs.writeFileSync(PATHS.CONFIG_PATH, "{}\n")
      mergeConfigWithDefaults()
      noticeUnreadableConfig()
      expect(takePluginNotices()).toEqual([])
    } finally {
      state.shellApiKey = shellKey
    }
  })

  test("can be written again once it reads", () => {
    fs.writeFileSync(PATHS.CONFIG_PATH, broken)
    reloadConfig()
    fs.writeFileSync(PATHS.CONFIG_PATH, '{ "smallModel": "fixed" }')
    expect(reloadConfig().smallModel).toBe("fixed")
    expect(writeConfig({ smallModel: "written" }).smallModel).toBe("written")
  })
})
