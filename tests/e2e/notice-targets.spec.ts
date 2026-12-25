/**
 * Every notice code lands on the right place in the real page.
 *
 * For each code in NOTICE_CODES (src/lib/notify/codes.ts) this opens the UI
 * harness on a scenario that holds the item the notice's params name, derives
 * the notice's target exactly as `notifyUser` does (`noticeTargetFor`) and
 * applies it the two ways a notification click does: the hash of a new window
 * (a click that opens Maximal), and `window.location.hash = …` in an open one
 * (shell/src-tauri/src/lib.rs, `open_settings_window`). It then checks the
 * item is in view, focused and highlighted, or that the dialog or request it
 * names opened. A second case per code names an item that no longer exists
 * and checks the page falls back to where that item lived.
 *
 * `FIXTURES` is typed by NoticeCode, so a new code without a fixture doesn't
 * compile, and the first test fails if one is missing at run time.
 *
 * Run: `bun run ui:harness -- --port 4747`, then
 * `bunx playwright test tests/e2e/notice-targets.spec.ts --workers=1`.
 */

import { type Locator, type Page, expect, test } from "@playwright/test"

import {
  NOTICE_CODES,
  type NoticeCode,
  type NoticeParams,
  noticeTargetFor,
} from "../../src/lib/notify/codes"
import { targetHash } from "../../src/lib/notify/target"

const BASE = process.env.UI_HARNESS_URL ?? "http://127.0.0.1:4747"

/** Where the target should land. */
type Landing =
  /** The element with this `data-focus-key` inside this section is scrolled
   *  into view, focused and highlighted. */
  | { item: { section: string; key: string } }
  /** This dialog is open. */
  | { dialog: string }
  /** This element was brought into view and highlighted. */
  | { revealed: string }
  /** The section shows, with nothing revealed and no dialog open. */
  | { page: string }

interface Fixture<C extends NoticeCode> {
  scenario: string
  params: NoticeParams<C>
  lands: Landing
  /** The same notice about an item that is gone, and the page it falls back
   *  to. Null when the code names no item (a fixed card). */
  gone: { scenario?: string; params: NoticeParams<C>; lands: Landing } | null
}

const RULE = { label: "Everything", used: "$4.00", limit: "$4.00" }
const ruleFixture = <C extends NoticeCode>(
  params: NoticeParams<C>,
  gone: NoticeParams<C>,
): Fixture<C> => ({
  scenario: "budget-limits",
  params,
  lands: { item: { section: "rules", key: "everything" } },
  gone: { params: gone, lands: { page: "rules" } },
})

/** Copilot refusals open the Account banner that shows Copilot's message. */
const copilotFixture: Fixture<"copilot-quota"> = {
  scenario: "upstream-rejection",
  params: {},
  lands: { item: { section: "account", key: "upstream-rejection" } },
  gone: null,
}

const FIXTURES: { [C in NoticeCode]: Fixture<C> } = {
  connected: {
    scenario: "connectors-detail-ready",
    params: {
      connectorId: "workiq",
      connector: "Work IQ",
      account: "ada@contoso.com",
    },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", connector: "Retired" },
      lands: { page: "connectors" },
    },
  },
  "sign-in-not-saved": {
    scenario: "connectors-detail-ready",
    params: { connectorId: "workiq", connector: "Work IQ" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", connector: "Retired" },
      lands: { page: "connectors" },
    },
  },
  // Connectors and the plugin runtime going quiet: the connector's page,
  // with its Sign in or Try again button.
  "connector-sign-in-needed": {
    scenario: "connectors-detail-signin-needed-cached",
    params: { connectorId: "workiq", connector: "Work IQ" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", connector: "Retired" },
      lands: { page: "connectors" },
    },
  },
  "connector-error": {
    scenario: "connectors-detail-failed",
    params: { connectorId: "workiq", connector: "Work IQ" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", connector: "Retired" },
      lands: { page: "connectors" },
    },
  },
  // No plugin runs: the Connectors page, which says so.
  "plugins-unavailable": {
    scenario: "connectors-list",
    params: {},
    lands: { page: "connectors" },
    gone: null,
  },
  "figjam-pair-requested": {
    scenario: "figjam-pairing",
    params: {
      connectorId: "figjam",
      name: "Roadmap workshop",
      board: "Roadmap",
    },
    lands: { dialog: "dialog.attention-dialog" },
    // The request was answered or expired: FigJam's page, no question.
    gone: {
      scenario: "figjam-ready",
      params: { connectorId: "figjam", name: "Roadmap workshop" },
      lands: { dialog: "dialog.plugin-details-dialog" },
    },
  },
  "images-approval-requested": {
    scenario: "images-approval",
    params: { connectorId: "images" },
    lands: { revealed: ".connector-status__actions" },
    gone: {
      scenario: "connectors-detail-ready",
      params: { connectorId: "images" },
      lands: { page: "connectors" },
    },
  },
  "rule-warning": ruleFixture(
    { rule: "everything", ...RULE, percent: "80" },
    { rule: "deleted-rule", ...RULE, percent: "80" },
  ),
  "rule-limit": ruleFixture(
    { rule: "everything", ...RULE },
    { rule: "deleted-rule", ...RULE },
  ),
  "rule-ask": ruleFixture(
    { rule: "everything", ...RULE },
    { rule: "deleted-rule", ...RULE },
  ),
  "rule-paused": ruleFixture(
    { rule: "everything", ...RULE, count: "3" },
    { rule: "deleted-rule", ...RULE, count: "3" },
  ),
  "app-conflict": {
    scenario: "signed-in",
    params: { appId: "claude-code", app: "Claude Code" },
    lands: { item: { section: "apps", key: "claude-code" } },
    gone: {
      params: { appId: "retired-app", app: "Retired" },
      lands: { page: "apps" },
    },
  },
  "app-owned-elsewhere": {
    scenario: "signed-in",
    params: { appId: "codex", app: "Codex CLI" },
    lands: { item: { section: "apps", key: "codex" } },
    gone: {
      params: { appId: "retired-app", app: "Retired" },
      lands: { page: "apps" },
    },
  },
  "restart-claude-desktop": {
    scenario: "signed-in",
    params: { app: "Claude" },
    lands: { item: { section: "apps", key: "claude-desktop" } },
    gone: null,
  },
  // Background failures: FigJam, Modelfiles, config.json, Copilot.
  "figjam-pair-expired": {
    scenario: "figjam-ready",
    params: { connectorId: "figjam", name: "Roadmap workshop" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", name: "Roadmap workshop" },
      lands: { page: "connectors" },
    },
  },
  "figjam-panel-joined": {
    scenario: "figjam-ready",
    params: { connectorId: "figjam", name: "zesty-penguin", board: "Roadmap" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", name: "zesty-penguin" },
      lands: { page: "connectors" },
    },
  },
  "figjam-agent-joined": {
    scenario: "figjam-ready",
    params: { connectorId: "figjam", process: "Claude Code" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired", process: "Claude Code" },
      lands: { page: "connectors" },
    },
  },
  "figjam-agent-unidentified": {
    scenario: "figjam-ready",
    params: { connectorId: "figjam" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired" },
      lands: { page: "connectors" },
    },
  },
  "figjam-bridge-failed": {
    scenario: "figjam-port-in-use",
    params: { connectorId: "figjam" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: {
      params: { connectorId: "retired" },
      lands: { page: "connectors" },
    },
  },
  "modelfile-problem": {
    scenario: "signed-in",
    params: { name: "local-llama" },
    lands: { dialog: "dialog.plugin-details-dialog" },
    gone: { params: { name: "deleted-modelfile" }, lands: { page: "models" } },
  },
  "config-unreadable": {
    scenario: "signed-in",
    params: {},
    lands: { item: { section: "diagnostics", key: "config" } },
    gone: null,
  },
  "copilot-quota": copilotFixture,
  "copilot-rate-limited": copilotFixture,
  "copilot-server-error": copilotFixture,
  "notification-test": {
    scenario: "signed-in",
    params: { testId: "t1" },
    lands: { item: { section: "appearance", key: "notifications" } },
    gone: null,
  },
  // Sign-in and Copilot notices open Account, which shows the account in use
  // or why there isn't one; the page is the item.
  "signed-in": {
    scenario: "signed-in",
    params: { account: "octocat" },
    lands: { page: "account" },
    gone: null,
  },
  "sign-in-failed": {
    scenario: "auth-error",
    params: {},
    lands: { page: "account" },
    gone: null,
  },
  "copilot-unreachable": {
    scenario: "auth-error",
    params: {},
    lands: { page: "account" },
    gone: null,
  },
  "account-switched": {
    scenario: "signed-in",
    params: { account: "octocat", previous: "hubot" },
    lands: { page: "account" },
    gone: null,
  },
}

test.describe.configure({ mode: "serial" })
test.use({ viewport: { width: 1100, height: 720 }, deviceScaleFactor: 1 })

async function useScenario(page: Page, scenario: string): Promise<void> {
  const response = await page.request.post(`${BASE}/__harness/scenario`, {
    data: { id: scenario },
  })
  expect(
    response.ok(),
    `UI harness not reachable at ${BASE}, or no scenario "${scenario}"`,
  ).toBe(true)
}

/** A click that opens Maximal: a new window at the target's hash. */
async function openCold(page: Page, hash: string): Promise<void> {
  await page.goto(`${BASE}/ui/settings/#${hash}`)
}

/** A click while Maximal is open: the shell sets the open window's hash. */
async function openWarm(page: Page, hash: string): Promise<void> {
  await page.goto(`${BASE}/ui/settings/#account`)
  await expect(page.locator('[data-section="account"]')).toBeVisible()
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`)
}

async function expectInView(locator: Locator): Promise<void> {
  await expect(locator).toBeInViewport()
}

async function expectLanding(page: Page, lands: Landing): Promise<void> {
  const openDialogs = page.locator("dialog[open]")
  if ("item" in lands) {
    const item = page.locator(
      `[data-section="${lands.item.section}"] [data-focus-key="${lands.item.key}"]`,
    )
    await expect(item).toHaveAttribute("data-deep-link-revealed", "")
    await expectInView(item)
    await expect(item).toBeFocused()
    return
  }
  if ("dialog" in lands) {
    await expect(page.locator(`${lands.dialog}[open]`)).toBeVisible()
    return
  }
  if ("revealed" in lands) {
    const element = page.locator(lands.revealed)
    await expect(element).toHaveAttribute("data-deep-link-revealed", "")
    await expectInView(element)
    return
  }
  await expect(page.locator(`[data-section="${lands.page}"]`)).toBeVisible()
  // Give a reveal that shouldn't happen the time one would take.
  await page.waitForTimeout(1_000)
  await expect(page.locator("[data-deep-link-revealed]")).toHaveCount(0)
  await expect(openDialogs).toHaveCount(0)
}

test("every notice code has a fixture", () => {
  for (const code of Object.keys(NOTICE_CODES)) {
    expect(
      Object.keys(FIXTURES),
      `tests/e2e/notice-targets.spec.ts needs a fixture for "${code}"`,
    ).toContain(code)
  }
})

function hashFor<C extends NoticeCode>(
  code: C,
  params: NoticeParams<C>,
): string {
  const target = noticeTargetFor(code, params)
  if (target === null)
    throw new Error(`${code} derives no target from its params`)
  return targetHash(target)
}

for (const code of Object.keys(FIXTURES) as Array<NoticeCode>) {
  const fixture = FIXTURES[code] as Fixture<NoticeCode>
  for (const [how, open] of [
    ["opening Maximal", openCold],
    ["in the open window", openWarm],
  ] as const) {
    test(`${code}: a click ${how} lands on what it names`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" })
      await useScenario(page, fixture.scenario)
      await open(page, hashFor(code, fixture.params))
      await expectLanding(page, fixture.lands)
    })
  }
  const gone = fixture.gone
  if (gone) {
    test(`${code}: a click about something gone lands on its page`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "reduce" })
      await useScenario(page, gone.scenario ?? fixture.scenario)
      await openCold(page, hashFor(code, gone.params))
      await expectLanding(page, gone.lands)
    })
  }
}
