import { type Page, expect, test } from "@playwright/test"

const BASE = process.env.UI_HARNESS_URL ?? "http://127.0.0.1:4747"
const SHOTS = process.env.FIGJAM_SHOTS_DIR

async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const scrollWidth = await page
    .locator("html")
    .evaluate((root: { scrollWidth: number }) => root.scrollWidth)
  expect(scrollWidth).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
}

test.use({ viewport: { width: 960, height: 720 }, deviceScaleFactor: 1 })

async function openFigjam(page: Page, scenario: string): Promise<void> {
  const response = await page.request.post(`${BASE}/__harness/scenario`, {
    data: { id: scenario },
  })
  expect(response.ok(), `UI harness not reachable at ${BASE}`).toBe(true)
  await page.goto(`${BASE}/ui/settings/#connectors/figjam`)
  await page.addStyleTag({
    content: "#__harness { display: none !important; }",
  })
  await expect(page.locator(".connector-status__steps")).toBeVisible()
}

test("a path fact offers Copy and keeps the raw path under For developers", async ({
  context,
  page,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await openFigjam(page, "figjam-ready")

  const steps = page.locator(".connector-status__steps li")
  await expect(steps).toHaveCount(4)
  await expect(steps.nth(2)).toContainText("⌘⇧G")

  // A plain browser can't open a file manager: Copy only.
  const row = page.locator(".connector-status__path")
  await expect(row.getByRole("button", { name: /Copy the path/ })).toBeVisible()
  await expect(row.getByRole("button", { name: /Show in/ })).toHaveCount(0)

  const developer = row.locator("details")
  await expect(developer.locator("code")).not.toBeVisible()
  await developer.locator("summary").click()
  await expect(developer.locator("code")).toContainText("manifest.json")
  // Never wider than the page: a long path wraps rather than scrolls.
  await expectNoHorizontalScroll(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/figjam-path-open.png` })

  await row.getByRole("button", { name: /Copy the path/ }).click()
  await expect(row.getByRole("button", { name: "Copied" })).toBeVisible()
  const copied = await page.evaluate("navigator.clipboard.readText()")
  expect(copied).toBe(
    "~/.local/share/maximal/plugins/figjam/figma-plugin/manifest.json",
  )
})

test("the path row holds at a narrow width", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 })
  await openFigjam(page, "figjam-ready")
  await page.locator(".connector-status__path summary").click()
  await expectNoHorizontalScroll(page)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/figjam-path-narrow.png` })
})
