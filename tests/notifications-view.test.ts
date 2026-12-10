/**
 * Settings → Appearance → Notifications: how the saved switch and the OS
 * permission combine into what the row shows (`notificationsView`).
 */

import { describe, expect, test } from "bun:test"

import type {
  NotificationPermission,
  NotificationPermissionState,
} from "../shell/src/tauri/notification-permission"
import type { NotificationSettings } from "../src/lib/config/settings-types"

import { notificationsView } from "../shell/src/ui/features/notifications/notifications-view"

const saved = (enabled: boolean): NotificationSettings => ({
  enabled,
  app_connected: true,
})

const os = (state: NotificationPermissionState): NotificationPermission => ({
  state,
  canOpenSettings: true,
})

describe("notificationsView", () => {
  test("denied shows the switch off and disabled, blocks the test, and keeps the preference", () => {
    for (const enabled of [true, false]) {
      expect(notificationsView(true, saved(enabled), os("denied"))).toEqual({
        switchChecked: false,
        switchDisabled: true,
        canTest: false,
        prompt: "blocked",
      })
    }
  })

  test("allowed shows the saved preference, enabled, with nothing to ask", () => {
    for (const enabled of [true, false]) {
      expect(notificationsView(true, saved(enabled), os("allowed"))).toEqual({
        switchChecked: enabled,
        switchDisabled: false,
        canTest: true,
        prompt: null,
      })
    }
  })

  test("when permission comes back the switch returns to the saved preference", () => {
    const settings = saved(true)
    expect(notificationsView(true, settings, os("denied")).switchChecked).toBe(
      false,
    )
    expect(notificationsView(true, settings, os("allowed")).switchChecked).toBe(
      true,
    )
  })

  test("not determined offers Allow and leaves the switch alone", () => {
    expect(notificationsView(true, saved(true), os("not-asked"))).toEqual({
      switchChecked: true,
      switchDisabled: false,
      canTest: true,
      prompt: "not-asked",
    })
  })

  test("quiet, unavailable and unknown each say what they can", () => {
    expect(notificationsView(true, saved(true), os("quiet")).prompt).toBe(
      "quiet",
    )
    expect(notificationsView(true, saved(true), os("unavailable")).prompt).toBe(
      "unavailable",
    )
    const unknown = notificationsView(true, saved(true), os("unknown"))
    expect(unknown.prompt).toBeNull()
    expect(unknown.switchDisabled).toBe(false)
  })

  test("before anything loads the switch shows on but can't be used", () => {
    expect(notificationsView(true, null, null)).toEqual({
      switchChecked: true,
      switchDisabled: true,
      canTest: true,
      prompt: null,
    })
  })

  test("a plain browser says it needs the app", () => {
    expect(notificationsView(false, saved(true), null).prompt).toBe("browser")
    expect(notificationsView(false, saved(true), null).switchDisabled).toBe(
      false,
    )
  })
})
