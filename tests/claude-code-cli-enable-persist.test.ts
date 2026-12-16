/**
 * Regression for #229: the CLI enable/disable path must persist the durable
 * routing-intent flag (`config.apps.claudeCode.enabled`), not just write
 * settings.json. Before the fix, `maximal app claude-code --enable` wrote the
 * base URL but left the flag unset, so boot/shutdown self-heal (which gates on
 * `claudeCodeRoutingIntended()`) never ran for CLI users.
 *
 * These drive `claudeCodeApp.enable()/disable()` directly — that's the exact
 * seam the CLI dispatch (`src/apps/cli.ts` → enableApp/disableApp) invokes, and
 * now the single owner of the flag. Isolation, no mock.module (avoids Bun's
 * forward-persisting hazard — see apps-cli.test.ts):
 *   - CLAUDE_CONFIG_DIR → a temp dir, so applyProxyBaseUrl writes a throwaway
 *     settings.json instead of the developer's real ~/.claude/settings.json.
 *   - config.json lives under MAXIMAL_CONFIG_DIR, already redirected to a temp
 *     dir by the global preload (tests/test-setup.ts); we reset it per test.
 */

import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { claudeCodeApp } from "~/apps/claude-code"
import { isProxyBaseUrlConfigured } from "~/apps/claude-code/config"
import { claudeCodeRoutingIntended } from "~/apps/claude-code/reconcile"
import { getConfig, writeConfig } from "~/lib/config/config"

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cc-cli-persist-"))
const SETTINGS = path.join(TMP_DIR, "settings.json")
const savedConfigDir = process.env.CLAUDE_CONFIG_DIR

beforeEach(() => {
  // Route claude-code settings.json writes into the temp dir.
  process.env.CLAUDE_CONFIG_DIR = TMP_DIR
  fs.rmSync(SETTINGS, { force: true })
  // Start with a usable key and no routing intent for each case.
  writeConfig({ auth: { apiKeys: ["test-api-key"] } })
})

afterAll(() => {
  if (savedConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = savedConfigDir
  }
  fs.rmSync(TMP_DIR, { recursive: true, force: true })
  writeConfig({})
})

describe("claude-code CLI enable/disable persists routing intent (#229)", () => {
  test("enable() persists config.apps.claudeCode.enabled = true", async () => {
    expect(claudeCodeRoutingIntended()).toBe(false)

    const result = await claudeCodeApp.enable()

    expect(result.success).toBe(true)
    expect(result.conflict).toBeNull()
    // The durable intent flag is now set — boot/shutdown self-heal will run.
    expect(getConfig().apps?.claudeCode?.enabled).toBe(true)
    expect(claudeCodeRoutingIntended()).toBe(true)
    // settings.json was actually written too.
    expect(isProxyBaseUrlConfigured(SETTINGS)).toBe(true)
  })

  test("disable() persists config.apps.claudeCode.enabled = false", async () => {
    await claudeCodeApp.enable()
    expect(claudeCodeRoutingIntended()).toBe(true)

    await claudeCodeApp.disable()

    expect(getConfig().apps?.claudeCode?.enabled).toBe(false)
    expect(claudeCodeRoutingIntended()).toBe(false)
    expect(isProxyBaseUrlConfigured(SETTINGS)).toBe(false)
  })

  test("enable provisions a key and persists routing intent when none exists", async () => {
    writeConfig({})

    const result = await claudeCodeApp.enable()

    expect(result.success).toBe(true)
    expect(claudeCodeRoutingIntended()).toBe(true)
    expect(getConfig().auth?.apiKeyEntries).toHaveLength(1)
    expect(getConfig().auth?.apiKeyEntries?.[0]?.key).toMatch(/^mxl_[\w-]+$/u)
    expect(isProxyBaseUrlConfigured(SETTINGS)).toBe(true)
  })

  test("enable does not clobber sibling apps config", async () => {
    writeConfig({
      auth: { apiKeys: ["test-api-key"] },
      apps: { claudeDesktop: { enabled: true } },
    })

    await claudeCodeApp.enable()

    const apps = getConfig().apps
    expect(apps?.claudeCode?.enabled).toBe(true)
    expect(apps?.claudeDesktop?.enabled).toBe(true)
  })
})
