/**
 * OS notifications: the switch persists in config.json, a test notification
 * travels the notice queue to the shell and back, and the routes answer for
 * on, off and no app. Real modules with the preload's temp MAXIMAL_CONFIG_DIR;
 * no module mocks. The shell's side (taking notices, reporting) is played by
 * the same routes it calls.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import type {
  NotificationSettings,
  NotificationTestResult,
} from "~/lib/config/settings-types"

import { getConfig, reloadConfig, writeConfig } from "~/lib/config/config"
import {
  __resetOsNotificationsForTests,
  APP_CONNECTED_WINDOW_MS,
  notificationTestResult,
  startNotificationTest,
  takeNoticesForApp,
  TEST_TIMEOUT_MS,
} from "~/lib/os-notifications"
import { PATHS } from "~/lib/platform/paths"
import { queueNotice, takePluginNotices } from "~/lib/plugins/notices"
import { noticesRoutes } from "~/routes/settings/notices"
import { notificationsRoutes } from "~/routes/settings/notifications"

beforeEach(() => {
  __resetOsNotificationsForTests()
  takePluginNotices()
  writeConfig({})
})

afterEach(() => {
  __resetOsNotificationsForTests()
  takePluginNotices()
  writeConfig({})
})

async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T
}

function put(enabled: unknown): Promise<Response> {
  return Promise.resolve(
    notificationsRoutes.request("/", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled }),
    }),
  )
}

async function startTest(): Promise<NotificationTestResult> {
  const res = await notificationsRoutes.request("/test", { method: "POST" })
  expect(res.status).toBe(200)
  return json<NotificationTestResult>(res)
}

interface TakenNotice {
  plugin: string
  code: string
  params: Record<string, string>
}

/** The shell's poll: take every notice. */
async function shellTakes(): Promise<Array<TakenNotice>> {
  const res = await noticesRoutes.request("/plugins", { method: "POST" })
  expect(res.status).toBe(200)
  return (await json<{ notices: Array<TakenNotice> }>(res)).notices
}

async function readTest(id: string): Promise<NotificationTestResult> {
  return json<NotificationTestResult>(
    await notificationsRoutes.request(`/test/${id}`),
  )
}

function report(id: string, body: unknown): Promise<Response> {
  return Promise.resolve(
    notificationsRoutes.request(`/test/${id}/result`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  )
}

describe("the switch", () => {
  test("defaults on, with no app connected", async () => {
    const res = await notificationsRoutes.request("/")
    expect(await json<NotificationSettings>(res)).toEqual({
      enabled: true,
      app_connected: false,
    })
  })

  test("persists to config.json as notifications.os and keeps other keys", async () => {
    writeConfig({ checkUpdates: false })
    const res = await put(false)
    expect(res.status).toBe(200)
    expect((await json<NotificationSettings>(res)).enabled).toBe(false)

    const onDisk = (await Bun.file(PATHS.CONFIG_PATH).json()) as {
      notifications?: { os?: boolean }
      checkUpdates?: boolean
    }
    expect(onDisk.notifications).toEqual({ os: false })
    expect(onDisk.checkUpdates).toBe(false)
    expect(reloadConfig().notifications?.os).toBe(false)

    await put(true)
    expect(getConfig().notifications?.os).toBe(true)
  })

  test("refuses anything but { enabled: boolean }", async () => {
    expect((await put("yes")).status).toBe(400)
    const extra = await notificationsRoutes.request("/", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: true, sound: true }),
    })
    expect(extra.status).toBe(400)
    expect(getConfig().notifications).toBeUndefined()
  })

  test("an app is connected while it takes notices", async () => {
    await shellTakes()
    const res = await notificationsRoutes.request("/")
    expect((await json<NotificationSettings>(res)).app_connected).toBe(true)
  })
})

describe("a test notification", () => {
  test("without an app says so, and queues nothing", async () => {
    expect(await startTest()).toEqual({
      id: null,
      status: "no-app",
      reason: null,
    })
    expect(takePluginNotices()).toEqual([])
  })

  test("without an app and with the switch off says it is off", async () => {
    await put(false)
    expect(await startTest()).toEqual({ id: null, status: "off", reason: null })
  })

  test("goes to the shell as a notice and returns its report", async () => {
    queueNotice({
      plugin: "x",
      name: "X",
      code: "c",
      message: "m",
      params: {},
      level: "informational",
      target: { surface: "settings", path: "account" },
    })
    await shellTakes()

    const startedAt = Date.now()
    const started = await startTest()
    expect(started.status).toBe("pending")
    const id = started.id ?? ""
    expect(id).not.toBe("")

    const taken = await shellTakes()
    expect(
      taken.map(({ plugin, code, params }) => ({
        plugin,
        code,
        testId: params.testId,
      })),
    ).toEqual([
      {
        plugin: "maximal",
        code: "notification-test",
        testId: id,
      },
    ])
    const expiresAt = Number(taken[0]?.params.expiresAtMs)
    expect(expiresAt).toBeGreaterThanOrEqual(startedAt + TEST_TIMEOUT_MS)
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + TEST_TIMEOUT_MS)

    const waiting = notificationsRoutes.request(`/test/${id}?wait=5000`)
    expect((await report(id, { status: "sent" })).status).toBe(204)
    expect(await json<NotificationTestResult>(await waiting)).toEqual({
      id,
      status: "sent",
      reason: null,
    })
  })

  test("with the switch off still reaches the shell, which reports off", async () => {
    await shellTakes()
    await put(false)
    const { id } = await startTest()
    expect(id).not.toBeNull()
    await shellTakes()
    await report(id ?? "", { status: "off" })
    const res = await notificationsRoutes.request(`/test/${id}`)
    expect((await json<NotificationTestResult>(res)).status).toBe("off")
  })

  test("after the switch goes off and on again, a test is sent", async () => {
    await shellTakes()
    await put(false)
    await put(true)

    const { id } = await startTest()
    expect(id).not.toBeNull()
    await shellTakes()
    // The shell decides from config.json, as show_os_notification reads it.
    const onDisk = (await Bun.file(PATHS.CONFIG_PATH).json()) as {
      notifications?: { os?: unknown }
    }
    const shellSees = onDisk.notifications?.os !== false
    await report(id ?? "", { status: shellSees ? "sent" : "off" })

    expect(await readTest(id ?? "")).toEqual({
      id,
      status: "sent",
      reason: null,
    })
    const res = await notificationsRoutes.request("/")
    expect((await json<NotificationSettings>(res)).enabled).toBe(true)
  })

  test("keeps the reason only for a failure", async () => {
    await shellTakes()
    const failed = (await startTest()).id ?? ""
    await report(failed, { status: "failed", reason: "no notification server" })
    const blocked = (await startTest()).id ?? ""
    await report(blocked, { status: "blocked", reason: "ignored" })
    expect((await readTest(failed)).reason).toBe("no notification server")
    expect(await readTest(blocked)).toEqual({
      id: blocked,
      status: "blocked",
      reason: null,
    })
  })

  test("passes on every outcome the shell can report", async () => {
    await shellTakes()
    for (const status of [
      "shown",
      "sent",
      "quiet",
      "blocked",
      "off",
      "unavailable",
    ] as const) {
      const { id } = await startTest()
      expect((await report(id ?? "", { status })).status).toBe(204)
      expect(await readTest(id ?? "")).toEqual({ id, status, reason: null })
    }
  })

  test("reports pending until the wait runs out", async () => {
    await shellTakes()
    const { id } = await startTest()
    const res = await notificationsRoutes.request(`/test/${id}?wait=20`)
    expect((await json<NotificationTestResult>(res)).status).toBe("pending")
  })

  test("refuses a malformed report and an unknown test", async () => {
    await shellTakes()
    const { id } = await startTest()
    expect((await report(id ?? "", { status: "delivered" })).status).toBe(400)
    expect((await report(id ?? "", { status: "granted" })).status).toBe(400)
    expect((await report("nope", { status: "sent" })).status).toBe(404)
    expect((await notificationsRoutes.request("/test/nope")).status).toBe(404)
  })
})

describe("timeouts", () => {
  test("a test nobody took is withdrawn and reads as no app", () => {
    takeNoticesForApp(1_000)
    const { id } = startNotificationTest(1_000)
    expect(
      notificationTestResult(id ?? "", 1_000 + TEST_TIMEOUT_MS)?.status,
    ).toBe("pending")
    expect(notificationTestResult(id ?? "", 1_001 + TEST_TIMEOUT_MS)).toEqual({
      id,
      status: "no-app",
      reason: null,
    })
    expect(takePluginNotices()).toEqual([])
  })

  test("a test the shell took but never reported has failed", () => {
    takeNoticesForApp(1_000)
    const { id } = startNotificationTest(1_000)
    takeNoticesForApp(2_000)
    expect(notificationTestResult(id ?? "", 2_000 + TEST_TIMEOUT_MS)).toEqual({
      id,
      status: "failed",
      reason: "Maximal didn't report back.",
    })
  })

  test("a late shell report cannot overwrite a settled timeout", async () => {
    takeNoticesForApp(1_000)
    const { id } = startNotificationTest(1_000)
    takeNoticesForApp(2_000)
    const settled = notificationTestResult(id ?? "", 2_001 + TEST_TIMEOUT_MS)

    expect((await report(id ?? "", { status: "shown" })).status).toBe(204)
    expect(notificationTestResult(id ?? "", 2_002 + TEST_TIMEOUT_MS)).toEqual(
      settled,
    )
  })

  test("an app that stopped taking notices is no longer connected", () => {
    takeNoticesForApp(1_000)
    expect(startNotificationTest(1_000 + APP_CONNECTED_WINDOW_MS).status).toBe(
      "pending",
    )
    expect(startNotificationTest(1_001 + APP_CONNECTED_WINDOW_MS).status).toBe(
      "no-app",
    )
  })
})
