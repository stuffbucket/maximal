//! OS notification policy, kept free of Tauri handles so it can be tested:
//! the Settings switch as config.json stores it, when to ask the OS for
//! permission, how the OS's permission is presented, what a test
//! notification reports, where a click on a notification leads, and how much
//! attention each notification asks for (a Dock bounce, or the menu-bar
//! icon's dot while the Dock icon is hidden; macOS).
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

/// How long a notification nobody has looked at keeps the menu-bar icon's
/// attention dot when nobody opens Maximal.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) const UNSEEN_NOTICE_TTL: Duration = Duration::from_secs(15 * 60);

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
    /// Whether it asks for attention (a bounce or the menu-bar dot):
    /// whenever the switch is on and nothing went wrong in Maximal or the
    /// OS, even if the OS blocks the banner.
    pub(super) fn asks_attention(&self) -> bool {
        use tauri_plugin_native_notify::Delivery as Os;
        !matches!(self, Self::Off | Self::Os(Os::Failed { .. }))
    }

    /// The OS's id for the notification, which a click reports back
    /// (macOS; the other platforms don't report clicks).
    pub(super) fn id(&self) -> Option<&str> {
        use tauri_plugin_native_notify::Delivery as Os;
        match self {
            Self::Os(Os::Shown { id } | Os::Quiet { id, .. }) => Some(id),
            _ => None,
        }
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
        // Maximal restarted after crashes: the logs say why.
        "restarted" => Some("diagnostics"),
        // Claude Code is still set to use a stopped Maximal.
        "claude-code-revert" => Some("apps/claude-code"),
        _ => None,
    }
}

/// The main-window surface a notification opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Surface {
    Settings,
    Rules,
}

/// Where a click on one notification leads: a surface, and a path inside it
/// (a Settings section, with a sub-page after a slash: `connectors/figjam`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct NoticeTarget {
    pub(super) surface: Surface,
    pub(super) path: String,
}

impl NoticeTarget {
    pub(super) fn settings(path: impl Into<String>) -> Self {
        Self {
            surface: Surface::Settings,
            path: path.into(),
        }
    }

    pub(super) fn rules() -> Self {
        Self {
            surface: Surface::Rules,
            path: String::new(),
        }
    }

    /// The main window's location hash for it, as `open_settings_window`
    /// takes it.
    pub(super) fn hash(&self) -> String {
        match (self.surface, self.path.as_str()) {
            (Surface::Settings, path) => path.to_owned(),
            (Surface::Rules, "") => "rules".to_owned(),
            (Surface::Rules, path) => format!("rules/{path}"),
        }
    }

    /// Where a request from a tray attention source is answered: the Rules
    /// surface for budget approvals, else the plugin's Connectors page.
    pub(super) fn for_attention_source(source: &str) -> Self {
        match source {
            "budget" => Self::rules(),
            plugin => Self::settings(format!("connectors/{plugin}")),
        }
    }
}

/// How many notifications' own targets are kept for a later click.
const NOTICE_TARGETS_KEPT: usize = 32;

/// Targets of the notifications that carry their own (`show_os_notification_at`),
/// by the OS's notification id, so a click opens exactly that place. Bounded:
/// the oldest are forgotten, and a click on one falls back to its kind's
/// section.
#[derive(Debug, Default)]
pub(super) struct NoticeTargets(std::collections::VecDeque<(String, NoticeTarget)>);

impl NoticeTargets {
    pub(super) fn remember(&mut self, id: &str, target: NoticeTarget) {
        if self.0.len() == NOTICE_TARGETS_KEPT {
            self.0.pop_front();
        }
        self.0.push_back((id.to_owned(), target));
    }

    pub(super) fn take(&mut self, id: &str) -> Option<NoticeTarget> {
        let index = self.0.iter().position(|(known, _)| known == id)?;
        self.0.remove(index).map(|(_, target)| target)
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

/// How much a notification asks of the person beyond its banner (macOS).
/// While the Dock icon is showing, the level is the Dock bounce: one
/// informational bounce, or a critical one that repeats until Maximal is
/// activated. While it is hidden (menu-bar-only mode), any level puts the
/// attention dot on the menu-bar icon until the person opens Maximal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Attention {
    None,
    Informational,
    Critical,
}

/// A notification's attention: its level, and whether it also keeps the
/// menu-bar dot while the Dock icon is showing (something to act on, not
/// only to see).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct NoticeAttention {
    pub(super) level: Attention,
    pub(super) badge: bool,
}

impl NoticeAttention {
    const fn level(level: Attention) -> Self {
        Self {
            level,
            badge: false,
        }
    }
}

/// The attention each kind of notification asks for (`show_os_notification`'s
/// `kind`).
pub(super) fn attention_for_kind(kind: &str) -> NoticeAttention {
    match kind {
        // The person just started Maximal, or it only confirms that apps
        // were set up: the banner is enough.
        "startup" | "working" => NoticeAttention::level(Attention::None),
        // Maximal can't run at all until the person looks: it couldn't
        // start, or it kept stopping and the shell stopped restarting it.
        "failed-start" | "stopped" => NoticeAttention::level(Attention::Critical),
        // A connector or a FigJam panel may need an answer.
        "plugin" => NoticeAttention {
            level: Attention::Informational,
            badge: true,
        },
        // "sign-in", "rejection", "update", "test" and anything new.
        _ => NoticeAttention::level(Attention::Informational),
    }
}

/// What a notice's attention does, given whether the Dock icon is showing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) struct AttentionEffect {
    /// Ask the Dock for attention at this level.
    pub(super) bounce: Option<Attention>,
    /// Put the attention dot on the menu-bar icon until Maximal is opened.
    pub(super) tray_dot: bool,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) fn attention_effect(attention: NoticeAttention, dock_visible: bool) -> AttentionEffect {
    if attention.level == Attention::None {
        return AttentionEffect {
            bounce: None,
            tray_dot: attention.badge,
        };
    }
    if dock_visible {
        AttentionEffect {
            bounce: Some(attention.level),
            tray_dot: attention.badge,
        }
    } else {
        AttentionEffect {
            bounce: None,
            tray_dot: true,
        }
    }
}

/// A notification the person hasn't looked at yet: the menu-bar icon shows
/// the attention dot until they open Maximal (from the menu bar, the Dock or
/// the notification) or `UNSEEN_NOTICE_TTL` passes.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) struct UnseenNotice {
    until: Option<Instant>,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
impl UnseenNotice {
    pub(super) fn raise(&mut self, now: Instant) {
        self.until = Some(now + UNSEEN_NOTICE_TTL);
    }

    /// The person opened Maximal. True if a dot was showing.
    pub(super) fn acknowledge(&mut self, now: Instant) -> bool {
        let was = self.active(now);
        self.until = None;
        was
    }

    pub(super) fn active(&self, now: Instant) -> bool {
        self.until.is_some_and(|until| now < until)
    }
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
            view(permission(
                Authorization::Authorized,
                Setting::Enabled,
                AlertStyle::Banner
            )),
            PermissionView::Allowed
        );
        assert_eq!(
            view(permission(
                Authorization::Denied,
                Setting::Disabled,
                AlertStyle::None
            )),
            PermissionView::Denied
        );
        assert_eq!(
            view(permission(
                Authorization::NotDetermined,
                Setting::NotSupported,
                AlertStyle::None
            )),
            PermissionView::NotAsked
        );
        assert_eq!(
            view(permission(
                Authorization::Authorized,
                Setting::Disabled,
                AlertStyle::Banner
            )),
            PermissionView::Quiet
        );
        assert_eq!(
            view(permission(
                Authorization::Authorized,
                Setting::Enabled,
                AlertStyle::None
            )),
            PermissionView::Quiet
        );
        assert_eq!(
            view(permission(
                Authorization::Provisional,
                Setting::Enabled,
                AlertStyle::Banner
            )),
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
        assert!(
            !called.get(),
            "nothing reaches the OS while the switch is off"
        );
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
    fn attention_is_asked_unless_off_or_failed() {
        use tauri_plugin_native_notify::Delivery as Os;
        assert!(!Delivery::Off.asks_attention());
        assert!(!Delivery::Os(Os::Failed { reason: "x".into() }).asks_attention());
        assert!(Delivery::Os(Os::Shown { id: "a".into() }).asks_attention());
        assert!(Delivery::Os(Os::Sent).asks_attention());
        assert!(Delivery::Os(Os::Blocked {
            authorization: Authorization::Denied
        })
        .asks_attention());
    }

    #[test]
    fn a_click_opens_the_section_the_notification_is_about() {
        assert_eq!(section_for_kind("test"), Some("appearance"));
        assert_eq!(section_for_kind("sign-in"), Some("account"));
        assert_eq!(section_for_kind("rejection"), Some("account"));
        assert_eq!(section_for_kind("plugin"), Some("connectors"));
        assert_eq!(section_for_kind("update"), Some("system"));
        assert_eq!(section_for_kind("restarted"), Some("diagnostics"));
        assert_eq!(
            section_for_kind("claude-code-revert"),
            Some("apps/claude-code")
        );
        assert_eq!(section_for_kind("stopped"), None);
        assert_eq!(section_for_kind("startup"), None);
        assert_eq!(section_for_kind(""), None);
    }

    #[test]
    fn a_notice_s_own_target_wins_until_it_is_clicked_or_forgotten() {
        let mut targets = NoticeTargets::default();
        targets.remember(
            "action-failed-1",
            NoticeTarget::for_attention_source("figjam"),
        );
        targets.remember(
            "action-failed-2",
            NoticeTarget::for_attention_source("budget"),
        );
        assert_eq!(
            targets.take("action-failed-1").map(|target| target.hash()),
            Some("connectors/figjam".to_owned())
        );
        assert_eq!(targets.take("action-failed-1"), None);
        assert_eq!(
            targets.take("action-failed-2"),
            Some(NoticeTarget {
                surface: Surface::Rules,
                path: String::new()
            })
        );
        assert_eq!(NoticeTarget::rules().hash(), "rules");
        for i in 0..=NOTICE_TARGETS_KEPT {
            targets.remember(&format!("n-{i}"), NoticeTarget::settings("apps"));
        }
        assert_eq!(targets.take("n-0"), None, "the oldest is forgotten");
        assert!(targets.take(&format!("n-{NOTICE_TARGETS_KEPT}")).is_some());
    }

    #[test]
    fn a_stopped_sidecar_asks_for_critical_attention() {
        assert_eq!(attention_for_kind("stopped").level, Attention::Critical);
        assert_eq!(
            attention_for_kind("failed-start").level,
            Attention::Critical
        );
        assert_eq!(
            attention_for_kind("restarted").level,
            Attention::Informational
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
    fn each_kind_asks_for_its_level() {
        let level = |kind: &str| attention_for_kind(kind).level;
        assert_eq!(level("startup"), Attention::None);
        assert_eq!(level("working"), Attention::None);
        assert_eq!(level("sign-in"), Attention::Informational);
        assert_eq!(level("rejection"), Attention::Informational);
        assert_eq!(level("update"), Attention::Informational);
        assert_eq!(level("test"), Attention::Informational);
        assert_eq!(level("plugin"), Attention::Informational);
        assert_eq!(level("failed-start"), Attention::Critical);
        assert!(attention_for_kind("plugin").badge);
        assert!(!attention_for_kind("update").badge);
    }

    #[test]
    fn the_dock_bounces_while_it_shows_and_the_menu_bar_dots_while_it_doesnt() {
        let informational = NoticeAttention::level(Attention::Informational);
        let critical = NoticeAttention::level(Attention::Critical);
        assert_eq!(
            attention_effect(informational, true),
            AttentionEffect {
                bounce: Some(Attention::Informational),
                tray_dot: false
            }
        );
        assert_eq!(
            attention_effect(critical, true),
            AttentionEffect {
                bounce: Some(Attention::Critical),
                tray_dot: false
            }
        );
        for attention in [informational, critical] {
            assert_eq!(
                attention_effect(attention, false),
                AttentionEffect {
                    bounce: None,
                    tray_dot: true
                }
            );
        }
        let badged = NoticeAttention {
            level: Attention::Informational,
            badge: true,
        };
        assert!(attention_effect(badged, true).tray_dot);
        let none = NoticeAttention::level(Attention::None);
        for dock_visible in [true, false] {
            assert_eq!(
                attention_effect(none, dock_visible),
                AttentionEffect {
                    bounce: None,
                    tray_dot: false
                }
            );
        }
    }

    #[test]
    fn an_unseen_notice_dots_until_acknowledged_or_expired() {
        let now = Instant::now();
        let mut unseen = UnseenNotice::default();
        assert!(!unseen.active(now));
        unseen.raise(now);
        assert!(unseen.active(now));
        assert!(unseen.active(now + UNSEEN_NOTICE_TTL - Duration::from_millis(1)));
        assert!(!unseen.active(now + UNSEEN_NOTICE_TTL));
        assert!(unseen.acknowledge(now));
        assert!(!unseen.active(now));
        assert!(!unseen.acknowledge(now), "nothing left to clear");
        unseen.raise(now);
        assert!(
            !unseen.acknowledge(now + UNSEEN_NOTICE_TTL),
            "already expired"
        );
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
