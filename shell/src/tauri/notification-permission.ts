// The shell's answer about OS notifications. No DOM or Tauri imports, so
// pure view code and its tests can use it.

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
