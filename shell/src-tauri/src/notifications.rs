//! OS notification policy, kept free of Tauri handles so it can be tested:
//! the Settings switch as config.json stores it, how the notification
//! plugin's permission answer is presented, what a test notification
//! reports, and the Dock attention that keeps a menu-bar-only Maximal's Dock
//! icon up while something needs the person (macOS).
//!
//! `show_os_notification` in lib.rs is the one place that shows an OS
//! notification; it applies all of this.

use std::path::Path;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::plugin::PermissionState;

/// The notice source and code the sidecar uses for a test notification
/// (`src/lib/os-notifications.ts`).
pub(super) const TEST_NOTICE_SOURCE: &str = "maximal";
pub(super) const TEST_NOTICE_CODE: &str = "notification-test";

/// How long a one-off notification keeps a menu-bar-only Maximal's Dock icon
/// up when nobody opens Maximal. A plugin request keeps it up until answered
/// or expired instead.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) const NOTICE_DOCK_LINGER: Duration = Duration::from_secs(60);

/// Whether config.json allows OS notifications: `notifications.os`, default
/// on. A missing or unreadable file, or a value that isn't a boolean, leaves
/// them on, matching the sidecar, which runs on its defaults in that case.
pub(super) fn enabled_in_config_text(raw: &str) -> bool {
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|config| {
            config
                .pointer("/notifications/os")
                .and_then(serde_json::Value::as_bool)
        })
        .unwrap_or(true)
}

/// `enabled_in_config_text` for the config.json in Maximal's data directory.
/// Read on every notification: they are rare, and the sidecar writes the file
/// when the switch changes, so there is nothing to keep in sync.
pub(super) fn enabled_in_config(data_dir: &Path) -> bool {
    std::fs::read_to_string(data_dir.join("config.json"))
        .map(|raw| enabled_in_config_text(&raw))
        .unwrap_or(true)
}

/// The OS permission as Settings shows it: tauri-plugin-notification's
/// `permission_state`, taken at its word. (On desktop, 2.3 answers
/// `Granted` without asking the OS.)
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(super) enum PermissionView {
    Allowed,
    Denied,
    NotAsked,
}

pub(super) fn permission_view(state: PermissionState) -> PermissionView {
    match state {
        PermissionState::Granted => PermissionView::Allowed,
        PermissionState::Denied => PermissionView::Denied,
        PermissionState::Prompt | PermissionState::PromptWithRationale => PermissionView::NotAsked,
    }
}

/// What Settings → Appearance → Notifications shows about the OS side.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct NotificationPermission {
    pub(super) state: PermissionView,
    /// There is an OS settings page to open (macOS, Windows).
    pub(super) can_open_settings: bool,
}

/// The OS page where the person allows or blocks Maximal's notifications.
/// macOS opens Notifications with Maximal selected (a development build
/// notifies as Terminal, so it opens the list); Windows opens Notifications.
pub(super) fn settings_url(identifier: &str, dev_build: bool) -> Option<String> {
    if cfg!(target_os = "macos") {
        let pane = "x-apple.systempreferences:com.apple.Notifications-Settings.extension";
        Some(if dev_build {
            pane.to_string()
        } else {
            format!("{pane}?id={identifier}")
        })
    } else if cfg!(target_os = "windows") {
        Some("ms-settings:notifications".to_string())
    } else {
        None
    }
}

/// What the choke point did with one notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Delivery {
    /// Handed to the OS through the notification plugin.
    Sent,
    /// The switch is off; nothing was shown.
    Off,
    Failed(String),
}

/// A test notification's report to the sidecar: status and, for `failed`,
/// the reason. `blocked` when the OS is known to refuse Maximal.
pub(super) fn test_outcome(
    delivery: &Delivery,
    permission: PermissionView,
) -> (&'static str, Option<String>) {
    match delivery {
        Delivery::Off => ("off", None),
        Delivery::Failed(reason) => ("failed", Some(reason.clone())),
        Delivery::Sent if permission == PermissionView::Denied => ("blocked", None),
        Delivery::Sent => ("sent", None),
    }
}

/// A test notice's id, if it is one and the id is safe in a URL path.
pub(super) fn test_notice_id(notice: &serde_json::Value) -> Option<&str> {
    let field = |name: &str| notice.get(name).and_then(serde_json::Value::as_str);
    if field("plugin") != Some(TEST_NOTICE_SOURCE) || field("code") != Some(TEST_NOTICE_CODE) {
        return None;
    }
    let id = notice.pointer("/params/testId")?.as_str()?;
    let safe = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    safe.then_some(id)
}

/// Why the Dock icon should stay up although no window is open (macOS,
/// menu-bar-only mode). Cleared when the person opens or closes Maximal's
/// window, when the plugin requests are answered or expire, or (for a
/// one-off notification) after `NOTICE_DOCK_LINGER`.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) struct DockAttention {
    /// A plugin request (e.g. a FigJam pairing) is waiting for an answer.
    waiting: bool,
    /// A one-off notification keeps the icon up until then.
    linger_until: Option<Instant>,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl DockAttention {
    pub(super) fn notice(&mut self, now: Instant) {
        self.linger_until = Some(now + NOTICE_DOCK_LINGER);
    }

    pub(super) fn request(&mut self) {
        self.waiting = true;
    }

    /// Every plugin request was answered or expired.
    pub(super) fn requests_cleared(&mut self) {
        self.waiting = false;
    }

    /// The person opened or closed Maximal's window: they've seen it.
    pub(super) fn dismiss(&mut self) {
        *self = Self::default();
    }

    pub(super) fn active(&self, now: Instant) -> bool {
        self.waiting || self.linger_until.is_some_and(|until| now < until)
    }
}

/// Whether the app should be a Regular (Dock) app: the Dock visibility mode
/// is "always", a window is shown, or something needs the person.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) fn wants_regular_policy(
    always_visible: bool,
    any_window_visible: bool,
    attention: bool,
) -> bool {
    always_visible || any_window_visible || attention
}

/// Whether `next` holds a request `prev` didn't: a new reason to bounce.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) fn attention_added<T: PartialEq>(prev: &[T], next: &[T]) -> bool {
    next.iter().any(|entry| !prev.contains(entry))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_switch_defaults_on_and_reads_notifications_os() {
        assert!(enabled_in_config_text(""));
        assert!(enabled_in_config_text("not json"));
        assert!(enabled_in_config_text("{}"));
        assert!(enabled_in_config_text(r#"{"notifications":{}}"#));
        assert!(enabled_in_config_text(r#"{"notifications":{"os":"no"}}"#));
        assert!(enabled_in_config_text(r#"{"notifications":{"os":true}}"#));
        assert!(!enabled_in_config_text(r#"{"notifications":{"os":false}}"#));
        assert!(!enabled_in_config_text(
            "\u{feff}{\"notifications\":{\"os\":false}}"
        ));
    }

    #[test]
    fn a_missing_config_file_leaves_notifications_on() {
        let dir =
            std::env::temp_dir().join(format!("maximal-notifications-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let _ = std::fs::remove_file(dir.join("config.json"));
        assert!(enabled_in_config(&dir));
        std::fs::write(dir.join("config.json"), r#"{"notifications":{"os":false}}"#).unwrap();
        assert!(!enabled_in_config(&dir));
        std::fs::write(dir.join("config.json"), r#"{"notifications":{"os":true}}"#).unwrap();
        assert!(enabled_in_config(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn permission_follows_the_plugin() {
        assert_eq!(
            permission_view(PermissionState::Granted),
            PermissionView::Allowed
        );
        assert_eq!(
            permission_view(PermissionState::Denied),
            PermissionView::Denied
        );
        assert_eq!(
            permission_view(PermissionState::Prompt),
            PermissionView::NotAsked
        );
    }

    #[test]
    fn test_outcomes_follow_the_switch_then_the_os() {
        assert_eq!(
            test_outcome(&Delivery::Off, PermissionView::Denied),
            ("off", None)
        );
        assert_eq!(
            test_outcome(&Delivery::Failed("boom".into()), PermissionView::Allowed),
            ("failed", Some("boom".to_string()))
        );
        assert_eq!(
            test_outcome(&Delivery::Sent, PermissionView::Denied),
            ("blocked", None)
        );
        assert_eq!(
            test_outcome(&Delivery::Sent, PermissionView::Allowed),
            ("sent", None)
        );
    }

    #[test]
    fn recognises_only_well_formed_test_notices() {
        let notice = |plugin: &str, code: &str, id: &str| serde_json::json!({ "plugin": plugin, "code": code, "params": { "testId": id } });
        let id = "0b6f6c1e-5d1c-4a59-9a53-0c5f5d1f2a10";
        assert_eq!(
            test_notice_id(&notice("maximal", "notification-test", id)),
            Some(id)
        );
        assert_eq!(
            test_notice_id(&notice("figjam", "notification-test", id)),
            None
        );
        assert_eq!(test_notice_id(&notice("maximal", "connected", id)), None);
        assert_eq!(
            test_notice_id(&notice("maximal", "notification-test", "../x")),
            None
        );
        assert_eq!(
            test_notice_id(&notice("maximal", "notification-test", "")),
            None
        );
    }

    #[test]
    fn settings_url_selects_maximal_outside_development() {
        let url = settings_url("co.stuffbucket.maximal", false);
        let dev = settings_url("co.stuffbucket.maximal", true);
        if cfg!(target_os = "macos") {
            assert_eq!(
                url.as_deref(),
                Some("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=co.stuffbucket.maximal")
            );
            assert_eq!(
                dev.as_deref(),
                Some("x-apple.systempreferences:com.apple.Notifications-Settings.extension")
            );
        } else if cfg!(target_os = "windows") {
            assert_eq!(url.as_deref(), Some("ms-settings:notifications"));
        } else {
            assert_eq!(url, None);
        }
    }

    #[test]
    fn a_notice_keeps_the_dock_icon_up_for_the_linger_only() {
        let now = Instant::now();
        let mut attention = DockAttention::default();
        assert!(!attention.active(now));
        attention.notice(now);
        assert!(attention.active(now));
        assert!(attention.active(now + NOTICE_DOCK_LINGER - Duration::from_millis(1)));
        assert!(!attention.active(now + NOTICE_DOCK_LINGER));
    }

    #[test]
    fn a_request_keeps_the_dock_icon_up_until_answered_or_dismissed() {
        let now = Instant::now();
        let mut attention = DockAttention::default();
        attention.request();
        assert!(attention.active(now + Duration::from_secs(3600)));
        attention.requests_cleared();
        assert!(!attention.active(now));

        attention.request();
        attention.notice(now);
        attention.dismiss();
        assert!(!attention.active(now));
    }

    #[test]
    fn answering_requests_keeps_a_pending_notice_linger() {
        let now = Instant::now();
        let mut attention = DockAttention::default();
        attention.request();
        attention.notice(now);
        attention.requests_cleared();
        assert!(attention.active(now));
        assert!(!attention.active(now + NOTICE_DOCK_LINGER));
    }

    #[test]
    fn the_dock_policy_is_regular_for_any_reason() {
        assert!(!wants_regular_policy(false, false, false));
        assert!(wants_regular_policy(true, false, false));
        assert!(wants_regular_policy(false, true, false));
        assert!(wants_regular_policy(false, false, true));
    }

    #[test]
    fn only_a_new_request_counts_as_added() {
        assert!(attention_added::<u8>(&[], &[1]));
        assert!(attention_added(&[1], &[1, 2]));
        assert!(!attention_added(&[1, 2], &[1]));
        assert!(!attention_added(&[1], &[1]));
        assert!(!attention_added::<u8>(&[1], &[]));
    }
}
