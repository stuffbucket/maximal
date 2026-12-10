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

import {
  notificationsView,
  TEST_RESULT_MS,
  type TestState,
  testButtonView,
} from "../shell/src/ui/features/notifications/notifications-view"

const saved = (enabled: boolean): NotificationSettings => ({
  enabled,
  app_connected: true,
})

const os = (state: NotificationPermissionState): NotificationPermission => ({
  state,
  canOpenSettings: true,
})

describe("notificationsView", () => {
  test("denied shows the switch off and disabled, hides the test, and keeps the preference", () => {
    for (const enabled of [true, false]) {
      expect(notificationsView(true, saved(enabled), os("denied"))).toEqual({
        switchChecked: false,
        switchDisabled: true,
        showTest: false,
        prompt: "blocked",
      })
    }
  })

  test("allowed shows the saved preference, enabled, with nothing to ask", () => {
    for (const enabled of [true, false]) {
      expect(notificationsView(true, saved(enabled), os("allowed"))).toEqual({
        switchChecked: enabled,
        switchDisabled: false,
        showTest: enabled,
        prompt: null,
      })
    }
  })

  test("the test row shows only with the switch on and the OS allowing", () => {
    const shows = (
      enabled: boolean,
      state: NotificationPermissionState | null,
      inApp = true,
    ): boolean =>
      notificationsView(inApp, saved(enabled), state ? os(state) : null)
        .showTest
    expect(shows(true, "allowed")).toBe(true)
    expect(shows(true, "quiet")).toBe(true)
    // Windows and Linux can't say; the test is how to find out.
    expect(shows(true, "unknown")).toBe(true)
    expect(shows(false, "allowed")).toBe(false)
    expect(shows(false, "unknown")).toBe(false)
    expect(shows(true, "denied")).toBe(false)
    expect(shows(true, "not-asked")).toBe(false)
    expect(shows(true, "unavailable")).toBe(false)
    expect(shows(true, null)).toBe(false)
    expect(shows(true, null, false)).toBe(false)
    expect(notificationsView(true, null, os("allowed")).showTest).toBe(false)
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
      showTest: false,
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
      showTest: false,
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

describe("testButtonView", () => {
  const NOW = 1_000_000
  const done = (
    status: Extract<TestState, { phase: "done" }>["result"]["status"],
    reason: string | null = null,
  ): TestState => ({
    phase: "done",
    result: { id: "t", status, reason },
    until: NOW + TEST_RESULT_MS,
  })

  test("reads Send test notification until pressed, and can't be pressed while sending", () => {
    expect(testButtonView({ phase: "idle" }, NOW)).toEqual({
      label: "appearance-notifications-test",
      detail: null,
      confirmed: false,
      busy: false,
      pressable: true,
    })
    expect(testButtonView({ phase: "sending" }, NOW)).toEqual({
      label: "appearance-notifications-test",
      detail: null,
      confirmed: false,
      busy: true,
      pressable: false,
    })
  })

  test("a shown or sent test flashes Sent, confirmed, and a press does nothing meanwhile", () => {
    for (const status of ["shown", "sent"] as const) {
      expect(testButtonView(done(status), NOW)).toEqual({
        label: "appearance-notifications-test-sent",
        detail: null,
        confirmed: true,
        busy: false,
        pressable: false,
      })
    }
  })

  test("the label returns to Send test notification once the flash is over", () => {
    const flash = done("shown")
    expect(testButtonView(flash, NOW + TEST_RESULT_MS - 1).label).toBe(
      "appearance-notifications-test-sent",
    )
    expect(testButtonView(flash, NOW + TEST_RESULT_MS)).toEqual({
      label: "appearance-notifications-test",
      detail: null,
      confirmed: false,
      busy: false,
      pressable: true,
    })
  })

  test("anything else flashes Not shown or Failed with the detail for the tooltip", () => {
    expect(testButtonView(done("quiet"), NOW)).toMatchObject({
      label: "appearance-notifications-test-not-shown",
      detail: { key: "appearance-notifications-test-quiet" },
      confirmed: false,
    })
    expect(testButtonView(done("blocked"), NOW).detail).toEqual({
      key: "appearance-notifications-test-blocked",
    })
    expect(testButtonView(done("unavailable"), NOW).detail).toEqual({
      key: "appearance-notifications-test-unavailable",
    })
    expect(testButtonView(done("failed", "boom"), NOW)).toMatchObject({
      label: "appearance-notifications-test-failed",
      detail: { reason: "boom" },
    })
    expect(testButtonView(done("pending"), NOW).detail).toEqual({
      key: "appearance-notifications-test-no-answer",
    })
  })
})
