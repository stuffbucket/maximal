/**
 * Plugin notices (`ctx.surface.notify`) reach the menu-bar shell: the
 * serving process queues each with the plugin's name, and
 * POST /settings/api/notices/plugins hands them over once, oldest first.
 */

import { afterEach, beforeEach, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { writeConfig } from "~/lib/config/config"
import { ShellNoticesResponse } from "~/lib/config/settings-types"
import { __resetNotifyUserForTests, notifyUser } from "~/lib/notify/notify-user"
import { composePluginGateway } from "~/lib/plugins/compose"
import { takePluginNotices } from "~/lib/plugins/notices"
import {
  reportRunnerCrash,
  startPlugins,
  stopPlugins,
} from "~/lib/plugins/runtime"
import { state } from "~/lib/runtime-state/state"
import { noticesRoutes } from "~/routes/settings/notices"

import { definePlugin, waitFor } from "./helpers/plugins"

const noisy = definePlugin("noisy", (ctx) => {
  ctx.surface.notify({
    code: "connected",
    message: "Noisy is connected as ada@contoso.com.",
    params: { connector: "Noisy", account: "ada@contoso.com" },
  })
  ctx.surface.notify({ code: "custom", message: "Something else." })
})

let storageRoot: string
const originalShellKey = state.shellApiKey

beforeEach(() => {
  storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-notices-"))
  takePluginNotices()
  __resetNotifyUserForTests()
  // The menu-bar shell started this sidecar, so notices are queued for it.
  state.shellApiKey = "plugin-notices-shell"
})

afterEach(async () => {
  state.shellApiKey = originalShellKey
  await stopPlugins()
  writeConfig({})
  fs.rmSync(storageRoot, { recursive: true, force: true })
})

async function take(): Promise<unknown> {
  const res = await noticesRoutes.request("/plugins", { method: "POST" })
  expect(res.status).toBe(200)
  return ShellNoticesResponse.parse(await res.json()).notices
}

test("a plugin's notices are handed to the shell once, with its name", async () => {
  writeConfig({ plugins: { noisy: { enabled: true } } })
  const gateway = composePluginGateway({ plugins: [noisy], storageRoot })
  await startPlugins({ gateway })
  await waitFor(() => gateway.get("noisy")?.lifecycle === "active")

  expect(await take()).toEqual([
    {
      plugin: "noisy",
      name: "NOISY",
      code: "connected",
      message: "Noisy is connected as ada@contoso.com.",
      params: {
        connector: "Noisy",
        account: "ada@contoso.com",
        connectorId: "noisy",
      },
      level: "none",
      target: { surface: "settings", path: "connectors/noisy" },
    },
    {
      plugin: "noisy",
      name: "NOISY",
      code: "custom",
      message: "Something else.",
      params: { connector: "NOISY", connectorId: "noisy" },
      level: "informational",
      target: { surface: "settings", path: "connectors/noisy" },
    },
  ])
  expect(await take()).toEqual([])
})

test("an invalid notice is refused and nothing is queued", async () => {
  const bad = definePlugin("bad", (ctx) => {
    ctx.surface.notify({ code: "Not A Code", message: "x" })
  })
  writeConfig({ plugins: { bad: { enabled: true } } })
  const gateway = composePluginGateway({ plugins: [bad], storageRoot })
  await startPlugins({ gateway })
  await waitFor(() => {
    const lifecycle = gateway.get("bad")?.lifecycle
    return lifecycle === "failed" || lifecycle === "active"
  })
  expect(gateway.get("bad")?.lifecycle).toBe("failed")
  // Only the plugin's failure to start reaches the shell, not its notice.
  expect(await take()).toMatchObject([{ code: "connector-error" }])
})

test("a plugin that fails to start is told once per failure", async () => {
  let broken = true
  const flaky = definePlugin("flaky", () => {
    if (broken) throw new Error("settings file is not valid JSON")
  })
  writeConfig({ plugins: { flaky: { enabled: true } } })
  const gateway = composePluginGateway({ plugins: [flaky], storageRoot })
  await startPlugins({ gateway })
  await waitFor(() => gateway.get("flaky")?.lifecycle === "failed")
  // Asked again while it is still failing: no repeat.
  await gateway.reconcile({ flaky: { enabled: true } })
  expect(await take()).toEqual([
    {
      plugin: "maximal",
      name: "Maximal",
      code: "connector-error",
      message: `FLAKY couldn't start: Plugin "flaky" failed during activation.`,
      params: { connectorId: "flaky", connector: "FLAKY" },
      level: "informational",
      target: { surface: "settings", path: "connectors/flaky" },
    },
  ])

  // Turned off and on again, still broken: a new failure, told again.
  await gateway.reconcile({ flaky: { enabled: false } })
  await waitFor(() => gateway.get("flaky")?.lifecycle === "disabled")
  await gateway.reconcile({ flaky: { enabled: true } })
  await waitFor(() => gateway.get("flaky")?.lifecycle === "failed")
  expect(await take()).toMatchObject([{ code: "connector-error" }])

  broken = false
  await gateway.reconcile({ flaky: { enabled: false } })
  await gateway.reconcile({ flaky: { enabled: true } })
  await waitFor(() => gateway.get("flaky")?.lifecycle === "active")
  expect(await take()).toEqual([])
})

test("notices raised at boot before the plugins start still reach the shell", async () => {
  // runAppBootHooks runs before startPlugins (run-server.ts).
  notifyUser({
    code: "app-conflict",
    message: "Maximal couldn't update Claude Code's settings.",
    params: { appId: "claude-code", app: "Claude Code" },
  })
  const gateway = composePluginGateway({ plugins: [], storageRoot })
  await startPlugins({ gateway })

  expect(await take()).toEqual([
    expect.objectContaining({
      code: "app-conflict",
      target: { surface: "settings", path: "apps", focus: "claude-code" },
    }),
  ])
})

test("plugins that can't start at all are told once", async () => {
  const gateway = await startPlugins({
    startRunner: () => Promise.resolve(undefined),
    packagedRuntime: true,
  })
  expect(gateway).toBeUndefined()
  expect(await take()).toEqual([
    {
      plugin: "maximal",
      name: "Maximal",
      code: "plugins-unavailable",
      message:
        "Maximal's plugins couldn't start, so connectors, FigJam and Maximal's plugin tools are unavailable. Quit and reopen Maximal; if this keeps happening, check the log.",
      params: {},
      level: "informational",
      target: { surface: "settings", path: "connectors" },
    },
  ])
})

test("a plugin runner crash is told only when its circuit opens, once", async () => {
  const crash = {
    at: 0,
    phase: "active" as const,
    code: 1,
    signal: null,
    reason: "crashed",
    indeterminateCalls: 0,
  }
  reportRunnerCrash(crash, false)
  reportRunnerCrash(crash, false)
  expect(await take()).toEqual([])
  reportRunnerCrash(crash, true)
  reportRunnerCrash(crash, false)
  reportRunnerCrash(crash, true)
  expect(await take()).toMatchObject([
    {
      code: "plugins-unavailable",
      message:
        "Maximal's plugin runner keeps stopping, so connectors, FigJam and Maximal's plugin tools are unavailable. Quit and reopen Maximal; if this keeps happening, check the log.",
      target: { surface: "settings", path: "connectors" },
    },
  ])
})
