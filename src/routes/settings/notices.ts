/**
 * /settings/api/notices — one-time notices for the menu-bar shell to show.
 *
 * POST /working hands over the "Maximal is working" notice (see
 * ~/lib/working-notice) and clears it, so the shell's poll shows it once.
 * POST /plugins hands over every queued notice (`notifyUser`,
 * ~/lib/notify/notify-user), as `ShellNoticesResponse`
 * (~/lib/config/settings-types), oldest first, including test notifications
 * (see ~/lib/os-notifications). POST, not GET: reading consumes them.
 */

import { Hono } from "hono"

import type { ShellNoticesResponse } from "~/lib/config/settings-types"

import { takeNoticesForApp } from "~/lib/os-notifications"
import { takeWorkingNotice } from "~/lib/working-notice"

export const noticesRoutes = new Hono()

noticesRoutes.post("/working", (c) => c.json({ notice: takeWorkingNotice() }))

noticesRoutes.post("/plugins", (c) => {
  const body: ShellNoticesResponse = { notices: takeNoticesForApp() }
  return c.json(body)
})
