//! OS notification policy, kept free of Tauri handles so it can be tested:
//! the Settings switch as config.json stores it, when to ask the OS for
//! permission, how the OS's permission is presented, what a test
//! notification reports, where a click on a notification leads, and the Dock
//! attention that keeps a menu-bar-only Maximal's Dock icon up while
//! something needs the person (macOS).
//!
//! `show_os_notification` in lib.rs is the one place that shows an OS
//! notification; it applies all of this. The OS side is
//! `tauri-plugin-native-notify` (packages/tauri-plugin-native-notify).

use std::path::Path;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri_plugin_native_notify::{Authorization, Availability, Permission};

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

/// Marks, in Maximal's data directory, that Maximal has asked the OS for
/// permission, so a person who never answers the prompt isn't asked again at
/// every launch. Settings' "Allow" asks regardless.
pub(super) const PERMISSION_ASKED_FILE: &str = "notification-permission-asked";

/// How long a notification waits for the person to answer the OS's
/// permission prompt before it is posted anyway (and, unanswered, refused).
pub(super) const PERMISSION_ANSWER_WAIT: Duration = Duration::from_secs(120);

/// Whether a notification about to be shown first asks the OS for
/// permission: only while the OS hasn't been asked (macOS prompts only
/// then) and Maximal never has. In practice that is the first notification
/// after the first launch ("Maximal is running" or the sign-in nudge). The
/// post waits for the answer, so the prompt never swallows it.
pub(super) fn should_ask_first(authorization: Authorization, asked_before: bool) -> bool {
    authorization == Authorization::NotDetermined && !asked_before
}

/// The choke point's decision: with the switch off nothing reaches the OS
/// (`show` isn't called); otherwise the OS's answer.
pub(super) async fn deliver<F, Fut>(enabled: bool, show: F) -> Delivery
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = tauri_plugin_native_notify::Delivery>,
{
    if !enabled {
        return Delivery::Off;
    }
    Delivery::Os(show().await)
}

/// The OS permission as Settings shows it.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(super) enum PermissionView {
    Allowed,
    Denied,
    NotAsked,
    /// Allowed, but delivered without banners (alerts off, alert style
    /// None, or provisional).
    Quiet,
    /// This build can't post (an unbundled development run).
    Unavailable,
    /// The OS can't say (Windows, Linux), or didn't answer.
    Unknown,
}

pub(super) fn permission_view(
    availability: &Availability,
    permission: Option<&Permission>,
) -> PermissionView {
    if let Availability::Unavailable { .. } = availability {
        return PermissionView::Unavailable;
    }
    let Some(permission) = permission else {
        return PermissionView::Unknown;
    };
    match permission.authorization {
        Authorization::NotDetermined => PermissionView::NotAsked,
        Authorization::Denied => PermissionView::Denied,
        Authorization::Unknown => PermissionView::Unknown,
        Authorization::Authorized | Authorization::Provisional | Authorization::Ephemeral => {
            if permission.quiet_reason().is_some() {
                PermissionView::Quiet
            } else {
                PermissionView::Allowed
            }
        }
    }
}

/// What Settings → Appearance → Notifications shows about the OS side.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct NotificationPermission {
    pub(super) state: PermissionView,
    /// There is an OS page for Maximal's notifications to open (macOS).
    pub(super) can_open_settings: bool,
}

/// The OS page where the person allows or blocks Maximal's notifications:
/// macOS opens Notifications with Maximal selected. Only macOS can report a
/// problem there, so only macOS needs one.
pub(super) fn settings_url(identifier: &str) -> Option<String> {
    cfg!(target_os = "macos").then(|| {
        format!(
            "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={identifier}"
        )
    })
}

/// What the choke point did with one notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Delivery {
    /// The switch is off; nothing was shown.
    Off,
    /// What the OS did with it.
    Os(tauri_plugin_native_notify::Delivery),
}

impl Delivery {
    /// Whether to bounce the Dock with it: whenever the switch is on and
    /// nothing went wrong in Maximal or the OS, even if the OS blocks the
    /// banner (as the plugin it replaces did).
    pub(super) fn bounces(&self) -> bool {
        use tauri_plugin_native_notify::Delivery as Os;
        !matches!(self, Self::Off | Self::Os(Os::Failed { .. }))
    }
}

/// A test notification's report to the sidecar: status and, for `failed`,
/// the reason (`NotificationTestOutcome` in src/lib/config/settings-types.ts).
pub(super) fn test_outcome(delivery: &Delivery) -> (&'static str, Option<String>) {
    use tauri_plugin_native_notify::Delivery as Os;
    match delivery {
        Delivery::Off => ("off", None),
        Delivery::Os(Os::Shown { .. }) => ("shown", None),
        Delivery::Os(Os::Sent) => ("sent", None),
        Delivery::Os(Os::Quiet { .. }) => ("quiet", None),
        Delivery::Os(Os::Blocked { .. }) => ("blocked", None),
        Delivery::Os(Os::Unavailable { .. }) => ("unavailable", None),
        Delivery::Os(Os::Failed { reason }) => ("failed", Some(reason.clone())),
    }
}

/// The Settings section a click on a notification of `kind` opens; `None`
/// opens Settings where it would open anyway.
pub(super) fn section_for_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "test" => Some("appearance"),
        "sign-in" | "rejection" => Some("account"),
        "plugin" => Some("connectors"),
        "update" => Some("system"),
        _ => None,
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
    use tauri_plugin_native_notify::{AlertStyle, Setting};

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

    fn permission(authorization: Authorization, alerts: Setting, style: AlertStyle) -> Permission {
        Permission {
            authorization,
            alerts,
            alert_style: style,
        }
    }

    #[test]
    fn the_permission_view_follows_the_os() {
        let available = Availability::Available;
        let view = |p: Permission| permission_view(&available, Some(&p));
        assert_eq!(
            view(permission(Authorization::Authorized, Setting::Enabled, AlertStyle::Banner)),
            PermissionView::Allowed
        );
        assert_eq!(
            view(permission(Authorization::Denied, Setting::Disabled, AlertStyle::None)),
            PermissionView::Denied
        );
        assert_eq!(
            view(permission(Authorization::NotDetermined, Setting::NotSupported, AlertStyle::None)),
            PermissionView::NotAsked
        );
        assert_eq!(
            view(permission(Authorization::Authorized, Setting::Disabled, AlertStyle::Banner)),
            PermissionView::Quiet
        );
        assert_eq!(
            view(permission(Authorization::Authorized, Setting::Enabled, AlertStyle::None)),
            PermissionView::Quiet
        );
        assert_eq!(
            view(permission(Authorization::Provisional, Setting::Enabled, AlertStyle::Banner)),
            PermissionView::Quiet
        );
        assert_eq!(view(Permission::UNKNOWN), PermissionView::Unknown);
        assert_eq!(permission_view(&available, None), PermissionView::Unknown);
        let unbundled = Availability::Unavailable {
            reason: "not a bundle".into(),
        };
        assert_eq!(
            permission_view(&unbundled, Some(&Permission::UNKNOWN)),
            PermissionView::Unavailable
        );
    }

    #[test]
    fn asks_first_only_once_and_only_while_the_os_hasnt_been_asked() {
        use Authorization::*;
        assert!(should_ask_first(NotDetermined, false));
        assert!(!should_ask_first(NotDetermined, true));
        for answered in [Denied, Authorized, Provisional, Ephemeral, Unknown] {
            assert!(!should_ask_first(answered, false), "{answered:?}");
        }
    }

    #[test]
    fn the_choke_point_honours_the_switch() {
        use tauri_plugin_native_notify::Delivery as Os;
        let shown = || Os::Shown { id: "a".into() };
        let called = std::cell::Cell::new(false);
        let off = tauri::async_runtime::block_on(deliver(false, || async {
            called.set(true);
            shown()
        }));
        assert_eq!(off, Delivery::Off);
        assert!(!called.get(), "nothing reaches the OS while the switch is off");
        let on = tauri::async_runtime::block_on(deliver(true, || async {
            called.set(true);
            shown()
        }));
        assert_eq!(on, Delivery::Os(shown()));
        assert!(called.get());
    }

    #[test]
    fn test_outcomes_report_what_the_os_did() {
        use tauri_plugin_native_notify::{Delivery as Os, QuietReason};
        assert_eq!(test_outcome(&Delivery::Off), ("off", None));
        assert_eq!(
            test_outcome(&Delivery::Os(Os::Shown { id: "a".into() })),
            ("shown", None)
        );
        assert_eq!(test_outcome(&Delivery::Os(Os::Sent)), ("sent", None));
        assert_eq!(
            test_outcome(&Delivery::Os(Os::Quiet {
                id: "a".into(),
                reason: QuietReason::AlertsOff
            })),
            ("quiet", None)
        );
        assert_eq!(
            test_outcome(&Delivery::Os(Os::Blocked {
                authorization: Authorization::Denied
            })),
            ("blocked", None)
        );
        assert_eq!(
            test_outcome(&Delivery::Os(Os::Unavailable {
                reason: "unbundled".into()
            })),
            ("unavailable", None)
        );
        assert_eq!(
            test_outcome(&Delivery::Os(Os::Failed {
                reason: "boom".into()
            })),
            ("failed", Some("boom".to_string()))
        );
    }

    #[test]
    fn the_dock_bounces_unless_off_or_failed() {
        use tauri_plugin_native_notify::Delivery as Os;
        assert!(!Delivery::Off.bounces());
        assert!(!Delivery::Os(Os::Failed { reason: "x".into() }).bounces());
        assert!(Delivery::Os(Os::Shown { id: "a".into() }).bounces());
        assert!(Delivery::Os(Os::Sent).bounces());
        assert!(Delivery::Os(Os::Blocked {
            authorization: Authorization::Denied
        })
        .bounces());
    }

    #[test]
    fn a_click_opens_the_section_the_notification_is_about() {
        assert_eq!(section_for_kind("test"), Some("appearance"));
        assert_eq!(section_for_kind("sign-in"), Some("account"));
        assert_eq!(section_for_kind("rejection"), Some("account"));
        assert_eq!(section_for_kind("plugin"), Some("connectors"));
        assert_eq!(section_for_kind("update"), Some("system"));
        assert_eq!(section_for_kind("startup"), None);
        assert_eq!(section_for_kind(""), None);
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
    fn settings_url_selects_maximal_on_macos_only() {
        let url = settings_url("co.stuffbucket.maximal");
        if cfg!(target_os = "macos") {
            assert_eq!(
                url.as_deref(),
                Some("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=co.stuffbucket.maximal")
            );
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
