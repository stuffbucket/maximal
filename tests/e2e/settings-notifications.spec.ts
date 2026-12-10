import { type Page, expect, test } from "@playwright/test"

const BASE = process.env.UI_HARNESS_URL ?? "http://127.0.0.1:4747"
const SETTINGS = `${BASE}/ui/settings/#appearance`
const SHOTS = process.env.NOTIFICATIONS_SHOTS_DIR

test.use({ viewport: { width: 960, height: 720 }, deviceScaleFactor: 1 })

test.beforeEach(async ({ request }) => {
  const response = await request.post(`${BASE}/__harness/scenario`, {
    data: { id: "signed-in" },
  })
  expect(response.ok(), `UI harness not reachable at ${BASE}`).toBe(true)
})

/**
 * Open Appearance as the menu-bar app would show it: a stand-in for the
 * Tauri bridge answers the shell's notification commands with `permission`
 * (everything else gets nothing), and the switch and test endpoints are
 * stubbed so each state is deterministic.
 */
async function openAppearance(
  page: Page,
  options: {
    permission: "allowed" | "denied" | "not-asked"
    enabled: boolean
    testStatus?: string
    grantOnListen?: boolean
  },
): Promise<void> {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.addInitScript(
    (config) => {
      let callback = 0
      let currentPermission = config.permission
      const callbacks = new Map<number, (event: unknown) => void>()
      const eventCallbacks = new Map<string, number>()
      Object.assign(globalThis, {
        __grantNotificationPermission: () => {
          currentPermission = "allowed"
          const id = eventCallbacks.get("notification:permission")
          if (id !== undefined) callbacks.get(id)?.({ payload: null })
        },
        __TAURI_INTERNALS__: {
          transformCallback: (handler: (event: unknown) => void) => {
            callback += 1
            callbacks.set(callback, handler)
            return callback
          },
          unregisterCallback: (id: number) => callbacks.delete(id),
          invoke: (cmd: string, args?: Record<string, unknown>) => {
            if (cmd === "plugin:event|listen") {
              const event = String(args?.event)
              const handler = Number(args?.handler)
              eventCallbacks.set(event, handler)
              if (config.grantOnListen && event === "notification:permission") {
                currentPermission = "allowed"
                callbacks.get(handler)?.({ payload: null })
              }
              return Promise.resolve(callback)
            }
            if (cmd === "plugin:event|unlisten")
              return Promise.resolve(undefined)
            return Promise.resolve(
              (
                cmd === "get_notification_permission"
                  || cmd === "request_notification_permission"
              ) ?
                { state: currentPermission, canOpenSettings: true }
              : undefined,
            )
          },
        },
      })
    },
    {
      permission: options.permission,
      grantOnListen: options.grantOnListen ?? false,
    },
  )
  await page.route("**/settings/api/notifications", (route) =>
    route.fulfill({ json: { enabled: options.enabled, app_connected: true } }),
  )
  await page.route("**/settings/api/notifications/test", (route) =>
    route.fulfill({ json: { id: "t1", status: "pending", reason: null } }),
  )
  await page.route("**/settings/api/notifications/test/t1*", async (route) => {
    // Long enough to see the button wait for the OS.
    await new Promise((resolve) => setTimeout(resolve, 150))
    await route.fulfill({
      json: { id: "t1", status: options.testStatus ?? "shown", reason: null },
    })
  })
  await page.goto(SETTINGS)
  await page.addStyleTag({
    content: "#__harness { display: none !important; }",
  })
  await expect(
    page.locator("[data-notifications-card] .switch input"),
  ).toHaveCount(1)
}

const card = (page: Page) => page.locator("[data-notifications-card]")
const testButton = (page: Page) =>
  card(page).locator("[data-notifications-test]")

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return
  await card(page).screenshot({ path: `${SHOTS}/${name}.png` })
}

test("on and allowed: the switch is on and the test row is there", async ({
  page,
}) => {
  await openAppearance(page, { permission: "allowed", enabled: true })
  const toggle = card(page).locator(".switch input")
  await expect(toggle).toBeChecked()
  await expect(toggle).toBeEnabled()
  await expect(testButton(page)).toBeVisible()
  await expect(card(page).locator(".callout")).toHaveCount(0)
  await shot(page, "1-on-allowed")
})

test("off in Maximal: the test row is gone", async ({ page }) => {
  await openAppearance(page, { permission: "allowed", enabled: false })
  await expect(card(page).locator(".switch input")).not.toBeChecked()
  await expect(testButton(page)).toHaveCount(0)
  await shot(page, "2-off")
})

test("blocked by macOS: switch off and disabled, the block is the row, no test", async ({
  page,
}) => {
  await openAppearance(page, { permission: "denied", enabled: true })
  const toggle = card(page).locator(".switch input")
  await expect(toggle).not.toBeChecked()
  await expect(toggle).toBeDisabled()
  const callout = card(page).locator(".callout.callout--error")
  await expect(callout).toContainText(
    "Notifications are blocked in System Settings.",
  )
  await expect(
    callout.getByRole("button", { name: "Open System Settings" }),
  ).toBeVisible()
  await expect(testButton(page)).toHaveCount(0)
  await shot(page, "3-blocked")
})

test("not allowed yet: Allow, and no test", async ({ page }) => {
  await openAppearance(page, { permission: "not-asked", enabled: true })
  await expect(card(page).getByRole("button", { name: "Allow" })).toBeVisible()
  await expect(testButton(page)).toHaveCount(0)
})

test("a grant during mount is not lost before the initial read", async ({
  page,
}) => {
  await openAppearance(page, {
    permission: "not-asked",
    enabled: true,
    grantOnListen: true,
  })
  await expect(card(page).getByRole("button", { name: "Allow" })).toHaveCount(0)
  await expect(testButton(page)).toBeVisible()
})

test("a grant after Allow returned refreshes the open page", async ({
  page,
}) => {
  await openAppearance(page, { permission: "not-asked", enabled: true })
  await card(page).getByRole("button", { name: "Allow" }).click()
  await expect(card(page).getByRole("button", { name: "Allow" })).toBeVisible()

  await page.evaluate(() => {
    const bridge = globalThis as typeof globalThis & {
      __grantNotificationPermission: () => void
    }
    bridge.__grantNotificationPermission()
  })

  await expect(card(page).getByRole("button", { name: "Allow" })).toHaveCount(0)
  await expect(testButton(page)).toBeVisible()
})

test("a test flashes Sent on the button without moving it, then reads as before", async ({
  page,
}) => {
  await openAppearance(page, { permission: "allowed", enabled: true })
  const button = testButton(page)
  const before = await button.boundingBox()
  await expect(button).toHaveAccessibleName("Send test notification")
  await button.click()
  await expect(button).toHaveAccessibleName("Sent ✓")
  await expect(button).toHaveAttribute("aria-disabled", "true")
  await expect(button).toHaveClass(/btn--confirmed/)
  // A press during the flash sends nothing.
  let tests = 0
  page.on("request", (request) => {
    if (
      request.method() === "POST"
      && request.url().endsWith("/notifications/test")
    ) {
      tests += 1
    }
  })
  // Forced: Playwright itself waits out aria-disabled.
  await button.click({ force: true })
  await expect(
    card(page).locator('[role="status"][aria-live="polite"]'),
  ).toHaveText("Sent ✓")
  const during = await button.boundingBox()
  expect(during?.width).toBe(before?.width)
  expect(during?.x).toBe(before?.x)
  await page.waitForTimeout(200)
  await shot(page, "4-sent")
  await expect(button).toHaveAccessibleName("Send test notification", {
    timeout: 4_000,
  })
  await expect(button).toHaveAttribute("aria-disabled", "false")
  expect(tests).toBe(0)
  expect((await button.boundingBox())?.width).toBe(before?.width)
})

test("an outcome other than success says so on the button, with the detail in its tooltip", async ({
  page,
}) => {
  await openAppearance(page, {
    permission: "allowed",
    enabled: true,
    testStatus: "quiet",
  })
  const button = testButton(page)
  await button.click()
  await expect(button).toHaveAccessibleName("Not shown")
  await expect(button).toHaveAttribute("title", "Delivered without a banner")
  await expect(
    card(page).locator('[role="status"][aria-live="polite"]'),
  ).toHaveText("Not shown. Delivered without a banner")
  await shot(page, "5-not-shown")
})
