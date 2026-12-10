import type { NotificationPermission } from "../../../tauri/notification-permission";
import type {
  NotificationSettings,
  NotificationTestResult,
} from "../../../../../src/lib/config/settings-types";

/** What the OS side asks of the person, at most one thing at a time. */
export type PermissionPrompt =
  /** macOS blocks Maximal: an error callout with Open System Settings. */
  | "blocked"
  /** Not allowed yet: a quiet line with Allow. */
  | "not-asked"
  /** Delivered without banners: a quiet line with Open System Settings. */
  | "quiet"
  /** This build can't post (an unbundled development run). */
  | "unavailable"
  /** A plain browser: no app to show notifications. */
  | "browser";

export interface NotificationsView {
  /** The switch's position: the saved preference, or off while the OS
   *  blocks Maximal (the saved preference is kept and comes back). */
  switchChecked: boolean;
  /** The switch can't be used: not loaded yet, or the OS blocks Maximal. */
  switchDisabled: boolean;
  /** Whether the "Send test notification" row is there at all: only with
   *  the switch on and the OS allowing Maximal (or unable to say, as on
   *  Windows and Linux), when a test can actually show something. */
  showTest: boolean;
  prompt: PermissionPrompt | null;
}

/**
 * Settings → Appearance → Notifications from the saved switch and the OS
 * permission. While macOS blocks Maximal the switch shows off and can't be
 * used, and the block (with its one remedy) is what the row is about.
 */
export function notificationsView(
  inApp: boolean,
  settings: NotificationSettings | null,
  permission: NotificationPermission | null,
): NotificationsView {
  const blocked = inApp && permission?.state === "denied";
  const granted =
    permission?.state === "allowed" ||
    permission?.state === "quiet" ||
    permission?.state === "unknown";
  return {
    switchChecked: !blocked && (settings?.enabled ?? true),
    switchDisabled: blocked || !settings,
    showTest: inApp && settings?.enabled === true && granted,
    prompt: permissionPrompt(inApp, permission),
  };
}

function permissionPrompt(
  inApp: boolean,
  permission: NotificationPermission | null,
): PermissionPrompt | null {
  if (!inApp) return "browser";
  switch (permission?.state) {
    case "denied":
      return "blocked";
    case "not-asked":
      return "not-asked";
    case "quiet":
      return "quiet";
    case "unavailable":
      return "unavailable";
    case "allowed":
    case "unknown":
    case undefined:
      return null;
  }
}

/** How long the test button shows its result before it reads "Send test
 *  notification" again (the account Refresh's "Updated ✓" holds as long). */
export const TEST_RESULT_MS = 1_600;

export type TestState =
  | { phase: "idle" }
  | { phase: "sending" }
  /** Shown on the button until `until` (ms since the epoch). */
  | { phase: "done"; result: NotificationTestResult; until: number };

/** The test button's face: a catalog key for its label, the detail for its
 *  tooltip and screen readers (outcomes other than success), whether it
 *  takes the confirmed tint, whether it is waiting for the OS (disabled),
 *  and whether a press does anything (not while a result is showing; the
 *  button keeps its full colour then, so the result reads clearly). */
export interface TestButtonView {
  label:
    | "appearance-notifications-test"
    | "appearance-notifications-test-sent"
    | "appearance-notifications-test-not-shown"
    | "appearance-notifications-test-failed";
  /** What happened: a catalog key, or the OS's own reason for a failure. */
  detail: { key: TestDetailKey } | { reason: string } | null;
  confirmed: boolean;
  busy: boolean;
  pressable: boolean;
}

type TestDetailKey =
  | "appearance-notifications-test-quiet"
  | "appearance-notifications-test-blocked"
  | "appearance-notifications-test-off"
  | "appearance-notifications-test-unavailable"
  | "appearance-notifications-test-no-app"
  | "appearance-notifications-test-no-answer";

/**
 * The button's face at `now`. Pressing sends the test (disabled while it
 * waits for the OS); the result replaces the label for `TEST_RESULT_MS`
 * (a press does nothing meanwhile), then the label returns to "Send test
 * notification".
 */
export function testButtonView(test: TestState, now: number): TestButtonView {
  const idle: TestButtonView = {
    label: "appearance-notifications-test",
    detail: null,
    confirmed: false,
    busy: false,
    pressable: true,
  };
  if (test.phase === "idle") return idle;
  if (test.phase === "sending") return { ...idle, busy: true, pressable: false };
  if (now >= test.until) return idle;
  const notShown = (key: TestDetailKey): TestButtonView => ({
    label: "appearance-notifications-test-not-shown",
    detail: { key },
    confirmed: false,
    busy: false,
    pressable: false,
  });
  const { status, reason } = test.result;
  switch (status) {
    case "shown":
    case "sent":
      return {
        label: "appearance-notifications-test-sent",
        detail: null,
        confirmed: true,
        busy: false,
        pressable: false,
      };
    case "quiet":
      return notShown("appearance-notifications-test-quiet");
    case "blocked":
      return notShown("appearance-notifications-test-blocked");
    case "off":
      return notShown("appearance-notifications-test-off");
    case "unavailable":
      return notShown("appearance-notifications-test-unavailable");
    case "no-app":
      return notShown("appearance-notifications-test-no-app");
    case "failed":
    case "pending":
      return {
        label: "appearance-notifications-test-failed",
        detail:
          reason ? { reason } : { key: "appearance-notifications-test-no-answer" },
        confirmed: false,
        busy: false,
        pressable: false,
      };
  }
}
