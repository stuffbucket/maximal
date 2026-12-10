/**
 * /settings/api/notifications — Settings → Appearance → Notifications.
 *
 * - `GET /` — `NotificationSettings`: the switch and whether a Maximal app is
 *   taking notifications.
 * - `PUT /` — `NotificationSettingsUpdate` (`{ enabled }`), saved to
 *   config.json as `notifications.os`; replies with `NotificationSettings`.
 * - `POST /test` — queue a test notification for the shell
 *   (`NotificationTestResult`, `pending` with an id, or settled at once when
 *   no app is connected).
 * - `GET /test/:id?wait=<ms>` — the test's result, waiting up to `wait` ms
 *   (at most 10 s) while it is pending.
 * - `POST /test/:id/result` — the shell's report (`NotificationTestReport`).
 *
 * See ~/lib/os-notifications. Auth-gated by the parent `/settings/api`
 * middleware.
 */

import type { Context } from "hono"

import { Hono } from "hono"

import {
  NotificationSettings,
  NotificationSettingsUpdate,
  NotificationTestReport,
  NotificationTestResult,
} from "~/lib/config/settings-types"
import { forwardError } from "~/lib/errors/error"
import {
  notificationSettings,
  reportNotificationTest,
  setOsNotificationsEnabled,
  startNotificationTest,
  waitForNotificationTest,
} from "~/lib/os-notifications"

import { respondValidated } from "./respond-validated"

/** The longest a `GET /test/:id` waits for the shell. */
const MAX_WAIT_MS = 10_000

function respondSettings(c: Context): Response {
  return respondValidated(
    c,
    { schema: NotificationSettings, label: "Notification settings" },
    notificationSettings(),
  )
}

function respondTest(c: Context, result: NotificationTestResult): Response {
  return respondValidated(
    c,
    { schema: NotificationTestResult, label: "Notification test" },
    result,
  )
}

function invalid(c: Context, message: string, details: unknown): Response {
  return c.json({ error: { message, type: "validation_error", details } }, 400)
}

function unknownTest(c: Context): Response {
  return c.json(
    { error: { message: "No such test notification", type: "not_found" } },
    404,
  )
}

export const notificationsRoutes = new Hono()

notificationsRoutes.get("/", (c) => respondSettings(c))

notificationsRoutes.put("/", async (c) => {
  try {
    const body = NotificationSettingsUpdate.safeParse(
      await c.req.json().catch(() => null),
    )
    if (!body.success) {
      return invalid(c, "Invalid notification settings", body.error.issues)
    }
    setOsNotificationsEnabled(body.data.enabled)
    return respondSettings(c)
  } catch (error) {
    return forwardError(c, error)
  }
})

notificationsRoutes.post("/test", (c) =>
  respondTest(c, startNotificationTest()),
)

notificationsRoutes.get("/test/:id", async (c) => {
  const requested = Number(c.req.query("wait") ?? 0)
  const waitMs =
    Number.isFinite(requested) ?
      Math.min(Math.max(requested, 0), MAX_WAIT_MS)
    : 0
  const result = await waitForNotificationTest(c.req.param("id"), waitMs)
  return result ? respondTest(c, result) : unknownTest(c)
})

notificationsRoutes.post("/test/:id/result", async (c) => {
  const body = NotificationTestReport.safeParse(
    await c.req.json().catch(() => null),
  )
  if (!body.success) {
    return invalid(c, "Invalid test notification report", body.error.issues)
  }
  if (!reportNotificationTest(c.req.param("id"), body.data)) {
    return unknownTest(c)
  }
  return c.body(null, 204)
})
