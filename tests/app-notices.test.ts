/**
 * Client app notices (src/apps/notices.ts, src/apps/claude-desktop/
 * restart-notice.ts): routing the person turned on that boot couldn't apply
 * (`app-conflict`, once per app and condition across launches), another
 * Maximal profile taking an app over (`app-owned-elsewhere`), and a
 * background rewrite of Claude Desktop's profile (`restart-claude-desktop`,
 * but not after the Settings toggle, whose dialog already says it). Driven
 * through the reconcilers' injectable intent and paths, with the shell
 * taking the queue.
 */

import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { ShellNotice } from "~/lib/config/settings-types"

import { readClaudeCodeSettings } from "~/apps/claude-code/config"
import {
  claudeCodeRoutingIntended,
  reconcileClaudeCodeOnBoot,
  reconcileClaudeCodeOnShutdown,
} from "~/apps/claude-code/reconcile"
import { claudeDesktopApp } from "~/apps/claude-desktop"
import {
  applyConfigLibraryProfile,
  gatewayProfile,
  getClaude3pDir,
} from "~/apps/claude-desktop/config"
import {
  reconcileClaudeDesktopOnBoot,
  refreshClaudeDesktopApiKey,
} from "~/apps/claude-desktop/reconcile"
import {
  checkDesktopRestart,
  desktopProfileKnown,
} from "~/apps/claude-desktop/restart-notice"
import { reconcileCodexOnBoot } from "~/apps/codex/reconcile"
import { profileIdForDirectory } from "~/apps/profile-identity"
import { getConfig, writeConfig } from "~/lib/config/config"
import { __resetNotifyUserForTests } from "~/lib/notify/notify-user"
import { targetHash } from "~/lib/notify/target"
import { PATHS } from "~/lib/platform/paths"
import { takePluginNotices } from "~/lib/plugins/notices"
import { state } from "~/lib/runtime-state/state"
import { setListeningPort } from "~/lib/start/proxy-port"

const originalShellKey = state.shellApiKey
let dir: string

function keyEntry(label: string, key: string) {
  return {
    id: `${label}-key`,
    label,
    key,
    enabled: true,
    created_at: "2026-12-01T00:00:00.000Z",
  }
}

/** What the shell's next poll takes: code, the row it opens. */
function taken(): Array<{ code: string; opens: string }> {
  return takePluginNotices().map((notice: ShellNotice) => ({
    code: notice.code,
    opens: targetHash(notice.target),
  }))
}

/** A new launch: the in-memory dedupe is gone, app-notices.json isn't. */
function relaunch(): void {
  __resetNotifyUserForTests()
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "app-notices-"))
  fs.rmSync(path.join(PATHS.APP_DIR, "app-notices.json"), { force: true })
  writeConfig({
    auth: {
      apiKeyEntries: [
        keyEntry("claude-code", "mxl_code"),
        keyEntry("claude-desktop", "mxl_first"),
      ],
    },
  })
  __resetNotifyUserForTests()
  takePluginNotices()
  state.shellApiKey = "app-notices-shell"
})

afterEach(() => {
  state.shellApiKey = originalShellKey
  setListeningPort(undefined)
  desktopProfileKnown(dir)
  fs.rmSync(dir, { recursive: true, force: true })
})

afterAll(() => {
  fs.rmSync(path.join(PATHS.APP_DIR, "app-notices.json"), { force: true })
  writeConfig({})
})

function settings(): string {
  return path.join(dir, "settings.json")
}

function libraryDir(): string {
  return path.join(getClaude3pDir(dir), "configLibrary")
}

describe("Claude Code at boot", () => {
  test("a malformed settings.json is told once, then again only after it was fixed", () => {
    fs.writeFileSync(settings(), "{ not json")

    reconcileClaudeCodeOnBoot(true, settings())
    expect(taken()).toEqual([
      { code: "app-conflict", opens: "apps?focus=claude-code" },
    ])

    // Every later launch finds the same file: nothing new to tell.
    relaunch()
    reconcileClaudeCodeOnBoot(true, settings())
    expect(taken()).toEqual([])

    // Fixed: routing applies, and a later breakage is news again.
    fs.writeFileSync(settings(), "{}")
    relaunch()
    reconcileClaudeCodeOnBoot(true, settings())
    reconcileClaudeCodeOnShutdown(true, settings())
    expect(taken()).toEqual([])
    fs.writeFileSync(settings(), "{ not json")
    relaunch()
    reconcileClaudeCodeOnBoot(true, settings())
    expect(taken()).toEqual([
      { code: "app-conflict", opens: "apps?focus=claude-code" },
    ])
  })

  test("a foreign ANTHROPIC_BASE_URL is told once, and a different conflict is news", () => {
    fs.writeFileSync(
      settings(),
      JSON.stringify({ env: { ANTHROPIC_BASE_URL: "https://corp.example" } }),
    )
    reconcileClaudeCodeOnBoot(true, settings())
    relaunch()
    reconcileClaudeCodeOnBoot(true, settings())
    expect(taken()).toEqual([
      { code: "app-conflict", opens: "apps?focus=claude-code" },
    ])

    fs.writeFileSync(settings(), JSON.stringify({ apiKeyHelper: "corp-key" }))
    relaunch()
    reconcileClaudeCodeOnBoot(true, settings())
    expect(taken()).toEqual([
      { code: "app-conflict", opens: "apps?focus=claude-code" },
    ])
  })

  test("routing taken over by another Maximal profile switches it off and says so", () => {
    // Routing this profile set up, then handed to another profile (the
    // markers name it) on another port.
    reconcileClaudeCodeOnBoot(true, settings())
    const other = profileIdForDirectory(path.join(dir, "other-profile"))
    const ours = readClaudeCodeSettings(settings()) as Record<
      string,
      Record<string, unknown>
    >
    fs.writeFileSync(
      settings(),
      JSON.stringify({
        ...ours,
        _maximalHelper: { ...ours._maximalHelper, profileId: other },
        _maximalProfile: { version: 1, profileId: other },
        env: { ...ours.env, ANTHROPIC_BASE_URL: "http://127.0.0.1:4999" },
      }),
    )
    writeConfig({ ...getConfig(), apps: { claudeCode: { enabled: true } } })

    reconcileClaudeCodeOnBoot(true, settings())

    expect(claudeCodeRoutingIntended()).toBe(false)
    expect(taken()).toEqual([
      { code: "app-owned-elsewhere", opens: "apps?focus=claude-code" },
    ])
  })

  test("nothing is told when routing applies or is off", () => {
    reconcileClaudeCodeOnBoot(true, settings())
    reconcileClaudeCodeOnShutdown(true, settings())
    fs.writeFileSync(settings(), "{ not json")
    reconcileClaudeCodeOnBoot(false, settings())
    expect(taken()).toEqual([])
  })
})

describe("Codex at boot", () => {
  test("an edited Maximal block is told once across launches", () => {
    const config = path.join(dir, "config.toml")
    fs.writeFileSync(config, 'model_provider = "openai"\n')
    reconcileCodexOnBoot(true, config, "/opt/maximal/bin/maximal")
    expect(taken()).toEqual([])
    fs.writeFileSync(
      config,
      fs
        .readFileSync(config, "utf8")
        .replace('model_provider = "maximal-app"', 'model_provider = "corp"'),
    )

    reconcileCodexOnBoot(true, config, "/opt/maximal/bin/maximal")
    relaunch()
    reconcileCodexOnBoot(true, config, "/opt/maximal/bin/maximal")

    expect(taken()).toEqual([
      { code: "app-conflict", opens: "apps?focus=codex" },
    ])
  })
})

describe("Claude Desktop", () => {
  test("another gateway profile applied is told once across launches", () => {
    fs.mkdirSync(libraryDir(), { recursive: true })
    const id = "11111111-2222-3333-4444-555555555555"
    fs.writeFileSync(
      path.join(libraryDir(), `${id}.json`),
      JSON.stringify({
        inferenceProvider: "gateway",
        inferenceGatewayBaseUrl: "https://corp.example",
      }),
    )
    fs.writeFileSync(
      path.join(libraryDir(), "_meta.json"),
      JSON.stringify({ appliedId: id, entries: [{ id, name: "Work" }] }),
    )

    reconcileClaudeDesktopOnBoot(true, dir)
    relaunch()
    reconcileClaudeDesktopOnBoot(true, dir)

    expect(taken()).toEqual([
      { code: "app-conflict", opens: "apps?focus=claude-desktop" },
    ])
  })

  test("a new port at boot asks for a restart once", () => {
    setListeningPort(5555)
    applyConfigLibraryProfile(dir, gatewayProfile(dir))
    setListeningPort(6666)

    reconcileClaudeDesktopOnBoot(true, dir)
    checkDesktopRestart(dir)
    checkDesktopRestart(dir)

    expect(taken()).toEqual([
      { code: "restart-claude-desktop", opens: "apps?focus=claude-desktop" },
    ])
  })

  test("a boot that changes nothing asks for nothing", () => {
    applyConfigLibraryProfile(dir, gatewayProfile(dir))
    reconcileClaudeDesktopOnBoot(true, dir)
    checkDesktopRestart(dir)
    expect(taken()).toEqual([])
  })

  test("a rotated key asks for a restart", () => {
    applyConfigLibraryProfile(dir, gatewayProfile(dir))
    reconcileClaudeDesktopOnBoot(true, dir)
    writeConfig({
      ...getConfig(),
      auth: { apiKeyEntries: [keyEntry("claude-desktop", "mxl_rotated")] },
    })

    refreshClaudeDesktopApiKey(true, dir)
    checkDesktopRestart(dir)

    expect(taken()).toEqual([
      { code: "restart-claude-desktop", opens: "apps?focus=claude-desktop" },
    ])
  })

  test("a change the Settings toggle made is left to its dialog", async () => {
    const realHome = os.homedir()
    reconcileClaudeDesktopOnBoot(false, realHome)

    // The toggle works on the (test sandbox's) home directory.
    expect((await claudeDesktopApp.enable()).success).toBe(true)
    checkDesktopRestart(realHome)
    expect(taken()).toEqual([])
    await claudeDesktopApp.disable()
    checkDesktopRestart(realHome)
    expect(taken()).toEqual([])
  })
})
