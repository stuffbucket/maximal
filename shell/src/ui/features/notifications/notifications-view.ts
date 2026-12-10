import type { NotificationPermission } from "../../../tauri/notification-permission";
import type { NotificationSettings } from "../../../../../src/lib/config/settings-types";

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
  /** Whether "Send test notification" can be pressed. */
  canTest: boolean;
  prompt: PermissionPrompt | null;
}

/**
 * Settings → Appearance → Notifications from the saved switch and the OS
 * permission. While macOS blocks Maximal the switch shows off and can't be
 * used, and the test can't be sent: nothing could show, and the block (with
 * its one remedy) is what the row is about.
 */
export function notificationsView(
  inApp: boolean,
  settings: NotificationSettings | null,
  permission: NotificationPermission | null,
): NotificationsView {
  const blocked = inApp && permission?.state === "denied";
  return {
    switchChecked: !blocked && (settings?.enabled ?? true),
    switchDisabled: blocked || !settings,
    canTest: !blocked,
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
