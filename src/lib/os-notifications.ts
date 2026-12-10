/**
 * OS notifications: the switch (Settings → Appearance → Notifications) and
 * the test notification.
 *
 * The switch is `notifications.os` in config.json, default on. The menu-bar
 * shell owns every OS notification and reads that key itself at its one
 * choke point (`show_os_notification` in shell/src-tauri/src/lib.rs), so a
 * notification is suppressed whether it started in the shell (sign-in,
 * updates, a failed start) or here (plugin and budget notices).
 *
 * A test notification travels the path real notices do: it is queued as a
 * notice (`~/lib/plugins/notices`), the shell takes it on its poll
 * (`takeNoticesForApp`), shows it through the choke point and reports what
 * happened (`reportNotificationTest`). Settings waits for that report
 * (`waitForNotificationTest`). Without a shell taking notices (the CLI, the
 * Linux service) there is no app to show it, and the test says so.
 */

import { randomUUID } from "node:crypto"

import type {
  NotificationSettings,
  NotificationTestReport,
  NotificationTestResult,
} from "~/lib/config/settings-types"

import {
  getConfig,
  isOsNotificationsEnabled,
  writeConfig,
} from "~/lib/config/config"
import { noticeTargetFor } from "~/lib/notify/codes"
import {
  type PluginNoticeView,
  queueNotice,
  takePluginNotices,
  withdrawNotices,
} from "~/lib/plugins/notices"

/** The notice source and code the shell recognises as a test. */
export const TEST_NOTICE_SOURCE = "maximal"
export const TEST_NOTICE_CODE = "notification-test" as const

/** The shell takes notices every 5 s; one seen this recently is connected. */
export const APP_CONNECTED_WINDOW_MS = 15_000

/** A test the shell hasn't reported on by now is given up. The absolute
 * deadline is sent with the notice so the shell never starts a bounded OS
 * delivery too late to report before settlement. */
export const TEST_TIMEOUT_MS = 35_000

/** Finished tests are forgotten after this long. */
const TEST_RETENTION_MS = 5 * 60_000

interface TestRecord {
  createdAt: number
  /** The shell took the notice. */
  taken: boolean
  result: NotificationTestResult | null
  waiters: Set<() => void>
}

let lastTakeAt: number | null = null
const tests = new Map<string, TestRecord>()

function isTestNotice(notice: PluginNoticeView): boolean {
  return (
    notice.plugin === TEST_NOTICE_SOURCE && notice.code === TEST_NOTICE_CODE
  )
}

/** Whether a Maximal app took notices recently enough to show one. */
export function isAppConnected(now = Date.now()): boolean {
  return lastTakeAt !== null && now - lastTakeAt <= APP_CONNECTED_WINDOW_MS
}

export function notificationSettings(now = Date.now()): NotificationSettings {
  return {
    enabled: isOsNotificationsEnabled(),
    app_connected: isAppConnected(now),
  }
}

export function setOsNotificationsEnabled(enabled: boolean): void {
  const config = getConfig()
  writeConfig({
    ...config,
    notifications: { ...config.notifications, os: enabled },
  })
}

/** The shell's take: every queued notice, oldest first. Records that an app
 *  is taking them and which tests it now has. */
export function takeNoticesForApp(now = Date.now()): Array<PluginNoticeView> {
  lastTakeAt = now
  const notices = takePluginNotices()
  for (const notice of notices) {
    if (!isTestNotice(notice)) continue
    const test = tests.get(notice.params.testId)
    if (test) test.taken = true
  }
  return notices
}

function forgetOldTests(now: number): void {
  for (const [id, test] of tests) {
    if (now - test.createdAt > TEST_RETENTION_MS) tests.delete(id)
  }
}

/**
 * Queue a test notification for the shell. Pending while an app is
 * connected; otherwise settled at once: `off` when the switch is off, else
 * `no-app`.
 */
export function startNotificationTest(
  now = Date.now(),
): NotificationTestResult {
  forgetOldTests(now)
  if (!isAppConnected(now)) {
    return {
      id: null,
      status: isOsNotificationsEnabled() ? "no-app" : "off",
      reason: null,
    }
  }
  const id = randomUUID()
  tests.set(id, {
    createdAt: now,
    taken: false,
    result: null,
    waiters: new Set(),
  })
  queueNotice({
    plugin: TEST_NOTICE_SOURCE,
    name: "Maximal",
    code: TEST_NOTICE_CODE,
    message: "This is a test notification from Maximal.",
    params: {
      testId: id,
      expiresAtMs: String(now + TEST_TIMEOUT_MS),
    },
    level: "informational",
    target: noticeTargetFor(TEST_NOTICE_CODE, { testId: id }) ?? {
      surface: "settings",
      path: "appearance",
    },
  })
  return { id, status: "pending", reason: null }
}

/** The shell's report on test `id`. False when there is no such test. */
export function reportNotificationTest(
  id: string,
  report: NotificationTestReport,
): boolean {
  const test = tests.get(id)
  if (!test) return false
  if (test.result) return true
  test.taken = true
  test.result = {
    id,
    status: report.status,
    reason: report.status === "failed" ? (report.reason ?? null) : null,
  }
  for (const wake of test.waiters) wake()
  return true
}

/**
 * Where test `id` stands: null for an unknown test. A test past
 * `TEST_TIMEOUT_MS` is settled: `no-app` if the shell never took it (and it
 * is withdrawn, so it can't appear later), `failed` if it took it but never
 * reported.
 */
export function notificationTestResult(
  id: string,
  now = Date.now(),
): NotificationTestResult | null {
  const test = tests.get(id)
  if (!test) return null
  if (test.result) return test.result
  if (now - test.createdAt <= TEST_TIMEOUT_MS) {
    return { id, status: "pending", reason: null }
  }
  if (!test.taken) {
    withdrawNotices(
      (notice) => isTestNotice(notice) && notice.params.testId === id,
    )
  }
  test.result =
    test.taken ?
      { id, status: "failed", reason: "Maximal didn't report back." }
    : { id, status: "no-app", reason: null }
  return test.result
}

/** Test `id`'s result once the shell reports, or after `waitMs` (still
 *  `pending` then). Null for an unknown test. */
export async function waitForNotificationTest(
  id: string,
  waitMs: number,
): Promise<NotificationTestResult | null> {
  const deadline = Date.now() + waitMs
  for (;;) {
    const result = notificationTestResult(id)
    const test = tests.get(id)
    const left = deadline - Date.now()
    if (!result || result.status !== "pending" || !test || left <= 0) {
      return result
    }
    const untilTimeout = test.createdAt + TEST_TIMEOUT_MS + 1 - Date.now()
    await new Promise<void>((resolve) => {
      const wake = (): void => {
        clearTimeout(timer)
        test.waiters.delete(wake)
        resolve()
      }
      const timer = setTimeout(wake, Math.max(0, Math.min(left, untilTimeout)))
      test.waiters.add(wake)
    })
  }
}

/** Forget every test and the last take. Tests only. */
export function __resetOsNotificationsForTests(): void {
  lastTakeAt = null
  tests.clear()
}
