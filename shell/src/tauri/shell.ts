import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import {
  INSTALL_UPDATE_OUTCOMES,
  type InstallUpdateOutcome,
} from "./install-update-outcome";

let shellKeyFetched = false;
let shellKeyCache: string | null = null;

export async function getShellApiKey(): Promise<string | null> {
  if (shellKeyFetched) return shellKeyCache;
  try {
    shellKeyCache = await invoke<string>("get_shell_api_key");
  } catch {
    shellKeyCache = null;
  }
  shellKeyFetched = true;
  return shellKeyCache;
}

export async function openUrl(url: string): Promise<void> {
  await invoke("plugin:opener|open_url", { url });
}

export async function revealPath(path: string): Promise<boolean> {
  return safeInvoke("plugin:opener|reveal_item_in_dir", { paths: [path] });
}

export async function safeInvoke(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<boolean> {
  try {
    await invoke(cmd, args);
    return true;
  } catch (err) {
    console.warn(`safeInvoke(${cmd}) failed:`, err);
    return false;
  }
}

/**
 * Whether "Update to X.Y.Z" installs the update in place (the Windows and
 * macOS apps). False in a plain browser, where the button opens the download
 * page.
 */
export async function updateInstallsInPlace(): Promise<boolean> {
  try {
    return (await invoke<boolean>("update_installs_in_place")) === true;
  } catch {
    return false;
  }
}

/**
 * Tell the shell that Settings just ran a fresh update check, so the tray's
 * "Update to X.Y.Z" item reads the result. A no-op outside the app.
 */
export async function refreshShellUpdateStatus(): Promise<void> {
  try {
    await invoke("refresh_update_status");
  } catch {
    // Not in the app, or the shell is busy: the tray catches up on its poll.
  }
}

/**
 * Run `onChange` whenever the shell ran an update check on its own (the
 * tray's "Check for updates"), so the page can re-read the status. Returns
 * nothing to undo: the page listens for its whole life. Does nothing outside
 * the app.
 */
export async function onShellUpdateCheck(onChange: () => void): Promise<void> {
  try {
    await listen("update:status", onChange);
  } catch {
    // Not in the app: no shell to hear from.
  }
}

export type { InstallUpdateOutcome };

/**
 * Run the shell's in-place update of `version`, which the person has just
 * confirmed in Settings' dialog: download, install and relaunch. The shell
 * skips its own native confirm only when `version` is the signed update it
 * would install; otherwise it asks natively, naming the version it found.
 * `onDownloading` fires once the download starts. A failed install is
 * reported by the shell itself, which then opens the download page.
 * Resolves "unavailable" where updates don't install in place (a plain
 * browser), so the caller opens the download page. Never resolves after a
 * successful install: the app relaunches.
 */
export async function installUpdate(
  version: string,
  onDownloading: () => void,
): Promise<InstallUpdateOutcome> {
  try {
    const onStep = new Channel<string>();
    onStep.onmessage = (step) => {
      if (step === "downloading") onDownloading();
    };
    const outcome = await invoke<unknown>("install_update", { onStep, version });
    return INSTALL_UPDATE_OUTCOMES.find((o) => o === outcome) ?? "unavailable";
  } catch (err) {
    console.warn("install_update failed:", err);
    return "unavailable";
  }
}

export type DockVisibilityMode = "always" | "when-window-open";

const DOCK_VISIBILITY_STORAGE_KEY = "maximal.dockVisibility";

export async function getDockVisibility(): Promise<DockVisibilityMode> {
  try {
    const mode = await invoke<string>("get_dock_visibility");
    if (mode === "always" || mode === "when-window-open") {
      return mode;
    }
  } catch {
    try {
      const stored = window.localStorage.getItem(DOCK_VISIBILITY_STORAGE_KEY);
      if (stored === "always" || stored === "when-window-open") {
        return stored;
      }
    } catch {
      // ignore storage errors
    }
  }
  return "always";
}

export async function setDockVisibility(
  mode: DockVisibilityMode,
): Promise<boolean> {
  try {
    window.localStorage.setItem(DOCK_VISIBILITY_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
  try {
    await invoke("set_dock_visibility", { mode });
    return true;
  } catch (err) {
    console.warn("set_dock_visibility failed:", err);
    return false;
  }
}

/** The OS permission for Maximal's notifications, as the shell reads it
 *  (`notifications::PermissionView` in shell/src-tauri). `quiet`: allowed,
 *  but delivered without banners. `unavailable`: this build can't post (an
 *  unbundled development run). `unknown`: the OS can't say (Windows,
 *  Linux). */
export type NotificationPermissionState =
  | "allowed"
  | "denied"
  | "not-asked"
  | "quiet"
  | "unavailable"
  | "unknown";

export interface NotificationPermission {
  state: NotificationPermissionState;
  /** There is an OS page for Maximal's notifications to open (macOS). */
  canOpenSettings: boolean;
}

/** The OS permission, or null outside the app (or a shell without it). */
export async function getNotificationPermission(): Promise<NotificationPermission | null> {
  try {
    return await invoke<NotificationPermission>("get_notification_permission");
  } catch {
    return null;
  }
}

/** Ask the OS to allow notifications (macOS shows its prompt while it
 *  hasn't asked), wait for the answer, then read the permission again. */
export async function requestNotificationPermission(): Promise<NotificationPermission | null> {
  try {
    return await invoke<NotificationPermission>("request_notification_permission");
  } catch {
    return null;
  }
}

/** Open the OS page where Maximal's notifications are allowed or blocked. */
export async function openNotificationSettings(): Promise<boolean> {
  try {
    return (await invoke<boolean>("open_notification_settings")) === true;
  } catch {
    return false;
  }
}

/** Have the shell take queued notices now (a just-queued test), rather than
 *  on its next poll. A no-op outside the app. */
export async function checkNoticesNow(): Promise<void> {
  try {
    await invoke("check_notices_now");
  } catch {
    // Not in the app: the sidecar has no shell to hand the test to.
  }
}

export type SaveTextFileOutcome = "saved" | "cancelled" | "failed";

/**
 * Save text as a file the person picks the place for. In the app that is the
 * system's save dialog (`save_text_file` in the shell), because a webview
 * can't be relied on to honour a download link; in a plain browser it is an
 * ordinary download.
 */
export async function saveTextFile(
  suggestedName: string,
  contents: string,
): Promise<SaveTextFileOutcome> {
  if ("__TAURI_INTERNALS__" in window) {
    try {
      const saved = await invoke<boolean>("save_text_file", {
        suggestedName,
        contents,
      });
      return saved ? "saved" : "cancelled";
    } catch (err) {
      console.warn("save_text_file failed:", err);
      return "failed";
    }
  }
  try {
    const url = URL.createObjectURL(new Blob([contents], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = suggestedName;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return "saved";
  } catch {
    return "failed";
  }
}
