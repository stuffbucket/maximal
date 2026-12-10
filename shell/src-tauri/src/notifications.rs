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

use serde::{Deserialize, Serialize};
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
/// every launch. The first notification remains pending for a late answer in
/// this process. Settings' "Allow" asks regardless.
pub(super) const PERMISSION_ASKED_FILE: &str = "notification-permission-asked";

/// When to log that the first notification is still waiting. The shared OS
/// request and that one pending delivery stay alive after this threshold.
pub(super) const PERMISSION_ANSWER_WAIT: Duration = Duration::from_secs(120);

/// Whether a notification about to be shown first asks the OS for
/// permission: only while the OS hasn't been asked (macOS prompts only
/// then) and Maximal never has. In practice that is the first notification
/// after the first launch ("Maximal is running" or the sign-in nudge). The
/// post waits for the answer, so the prompt never swallows it.
pub(super) fn should_ask_first(authorization: Authorization, asked_before: bool) -> bool {
    authorization == Authorization::NotDetermined && !asked_before
}

/// A real notice may be held for the first-run permission answer. A Settings
/// test has its own settlement deadline, so it must report the permission it
/// sees now rather than appear after that test has already settled.
pub(super) fn waits_for_permission(kind: &str) -> bool {
    kind != "test"
}

/// The choke point's decision. The switch is read before any preparation for
/// a fast `Off`, then again immediately before the OS call in case it changed
/// while a first-run permission prompt was open.
pub(super) async fn deliver<Enabled, Prepare, Prepared, Show, Shown>(
    enabled: Enabled,
    prepare: Prepare,
    show: Show,
) -> Delivery
where
    Enabled: Fn() -> bool,
    Prepare: FnOnce() -> Prepared,
    Prepared: std::future::Future<Output = ()>,
    Show: FnOnce() -> Shown,
    Shown: std::future::Future<Output = tauri_plugin_native_notify::Delivery>,
{
    if !enabled() {
        return Delivery::Off;
    }
    prepare().await;
    if !enabled() {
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

/// The exact point in Maximal's window a notification is about
/// (`NoticeTarget` in src/lib/config/settings-types.ts): `path` is the
/// location hash's path, whose first segment is a section of `surface`;
/// `focus` names an item on that page to scroll to and highlight; `open`
/// opens that item's detail or the request waiting on it. The sidecar sends
/// one with each notice; the shell's own notifications use `target_for_kind`.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub(super) struct NoticeTarget {
    pub(super) surface: String,
    pub(super) path: String,
    #[serde(default)]
    pub(super) focus: Option<String>,
    #[serde(default)]
    pub(super) open: Option<String>,
}

impl NoticeTarget {
    pub(super) fn settings(path: &str) -> Self {
        Self {
            surface: "settings".into(),
            path: path.into(),
            focus: None,
            open: None,
        }
    }

    fn focused(mut self, focus: &str) -> Self {
        self.focus = Some(focus.into());
        self
    }

    pub(super) fn rules() -> Self {
        Self {
            surface: "rules".into(),
            path: "rules".into(),
            focus: None,
            open: None,
        }
    }

    /// Where a request from a tray attention source is answered: the Rules
    /// surface for budget approvals, else the plugin's Connectors page.
    pub(super) fn for_attention_source(source: &str) -> Self {
        match source {
            "budget" => Self::rules(),
            plugin => Self::settings(&format!("connectors/{plugin}")),
        }
    }

    /// The location hash (without `#`) that opens it, built like
    /// `targetHash` in src/lib/notify/target.ts:
    /// `<path>[?focus=<item>&open=<detail|request>]`, each segment and the
    /// focus escaped like `encodeURIComponent`. `None` for a malformed
    /// target, whose click then opens Maximal where it would open anyway.
    pub(super) fn hash(&self) -> Option<String> {
        let mut segments = self.path.split('/').peekable();
        let section = *segments.peek()?;
        if surface_of_section(section) != self.surface {
            return None;
        }
        let mut path = Vec::new();
        for segment in segments {
            if segment.is_empty()
                || segment.chars().any(|c| matches!(c, '/' | '?' | '#') || c.is_whitespace())
            {
                return None;
            }
            path.push(encode_component(segment));
        }
        let mut query = Vec::new();
        if let Some(focus) = self.focus.as_deref().filter(|focus| !focus.is_empty()) {
            query.push(format!("focus={}", encode_component(focus)));
        }
        match self.open.as_deref() {
            None => {}
            Some(open @ ("detail" | "request")) => query.push(format!("open={open}")),
            Some(_) => return None,
        }
        let path = path.join("/");
        let hash = if query.is_empty() {
            path
        } else {
            format!("{path}?{}", query.join("&"))
        };
        (hash.len() <= MAX_TARGET_HASH).then_some(hash)
    }
}

/// The longest target hash the shell follows.
const MAX_TARGET_HASH: usize = 512;

/// The surface a section belongs to (`surfaceOfSection` in
/// src/lib/config/settings-types.ts).
pub(super) fn surface_of_section(section: &str) -> &'static str {
    match section {
        "rules" => "rules",
        "dashboard" => "dashboard",
        "sessions" => "sessions",
        _ => "settings",
    }
}

/// `encodeURIComponent`: everything but ASCII letters, digits and
/// `-_.!~*'()` is percent-encoded as UTF-8.
fn encode_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// Whether `hash` is one `NoticeTarget::hash` could have built, so it is
/// safe to put in a URL and hand to the page. A click's target comes back
/// from the OS, so it is checked again before it is followed.
pub(super) fn is_target_hash(hash: &str) -> bool {
    !hash.is_empty()
        && hash.len() <= MAX_TARGET_HASH
        && hash
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.!~*'()%/?=&".contains(&byte))
}

/// Where a click on one of the shell's own notifications of `kind` opens
/// Maximal; `None` opens it where it would open anyway.
pub(super) fn target_for_kind(kind: &str) -> Option<NoticeTarget> {
    match kind {
        "test" => Some(NoticeTarget::settings("appearance").focused("notifications")),
        "sign-in" | "rejection" => Some(NoticeTarget::settings("account")),
        "plugin" => Some(NoticeTarget::settings("connectors")),
        "update" => Some(NoticeTarget::settings("system")),
        "working" => Some(NoticeTarget::settings("apps")),
        "restarted" => Some(NoticeTarget::settings("diagnostics")),
        // Claude Code is still set to use a stopped Maximal.
        "claude-code-revert" => Some(NoticeTarget::settings("apps").focused("claude-code")),
        _ => None,
    }
}

/// The attention a sidecar notice's `level` asks for (`NoticeLevel` in
/// src/lib/config/settings-types.ts). Anything it asks for also keeps the
/// menu-bar dot while the Dock icon shows: a notice from the sidecar is
/// something to act on. An unknown level is informational.
pub(super) fn attention_for_level(level: &str) -> NoticeAttention {
    let level = match level {
        "none" => Attention::None,
        "critical" => Attention::Critical,
        _ => Attention::Informational,
    };
    NoticeAttention {
        level,
        badge: level != Attention::None,
    }
}

/// One notice as the sidecar queues it (`ShellNotice` in
/// src/lib/config/settings-types.ts).
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub(super) struct SidecarNotice {
    #[serde(default)]
    pub(super) plugin: String,
    #[serde(default)]
    pub(super) name: String,
    #[serde(default)]
    pub(super) code: String,
    #[serde(default)]
    pub(super) message: String,
    #[serde(default)]
    pub(super) params: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    pub(super) level: String,
    #[serde(default)]
    pub(super) target: Option<NoticeTarget>,
}

/// A sidecar notice's title and body in the person's language: the catalog's
/// `native-notice-<code>-title` and `-body` with its params (and the source's
/// `name`, unless a param has that name) filled in. A body that names a param the notice doesn't carry uses
/// `-body-short`. A code with no wording, or wording that still names a
/// missing param, shows the source's name (or "Maximal") and the sidecar's
/// English message, so a new code is never silent. `lookup` reads a catalog
/// key for the current locale.
pub(super) fn notice_wording(
    notice: &SidecarNotice,
    lookup: impl Fn(&str) -> Option<String>,
) -> (String, String) {
    let mut args: Vec<(&str, &str)> = notice
        .params
        .iter()
        .map(|(name, value)| (name.as_str(), value.as_str()))
        .collect();
    // `{name}` is the source's display name unless the notice carries its own
    // (a FigJam panel's name).
    if !notice.params.contains_key("name") {
        args.push(("name", notice.name.as_str()));
    }
    let fill = |key: String| -> Option<String> {
        let text = fill_placeholders(&lookup(&key)?, &args);
        (!has_placeholder(&text)).then_some(text)
    };
    let code = &notice.code;
    let worded = fill(format!("native-notice-{code}-title")).and_then(|title| {
        fill(format!("native-notice-{code}-body"))
            .or_else(|| fill(format!("native-notice-{code}-body-short")))
            .map(|body| (title, body))
    });
    worded.unwrap_or_else(|| {
        let title = if notice.name.trim().is_empty() {
            "Maximal".to_owned()
        } else {
            notice.name.clone()
        };
        (title, notice.message.clone())
    })
}

fn fill_placeholders(template: &str, args: &[(&str, &str)]) -> String {
    let mut out = template.to_owned();
    for (name, value) in args {
        out = out.replace(&format!("{{{name}}}"), value);
    }
    out
}

/// Whether `text` still holds a `{placeholder}`.
fn has_placeholder(text: &str) -> bool {
    let mut rest = text;
    while let Some(open) = rest.find('{') {
        let after = &rest[open + 1..];
        let Some(close) = after.find('}') else {
            return false;
        };
        let name = &after[..close];
        if !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return true;
        }
        rest = &after[close + 1..];
    }
    false
}

/// One OS notification as `show_os_notification` takes it: what it says,
/// the attention it asks for and where a click on it opens Maximal (a
/// `NoticeTarget::hash`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct OsNotice {
    /// What it is about; groups notifications of one kind (macOS thread).
    pub(super) kind: &'static str,
    pub(super) title: String,
    pub(super) body: String,
    pub(super) attention: NoticeAttention,
    pub(super) target: Option<String>,
}

impl OsNotice {
    /// One of the shell's own notifications: its kind's attention and target.
    pub(super) fn of_kind(kind: &'static str, title: String, body: String) -> Self {
        Self {
            kind,
            title,
            body,
            attention: attention_for_kind(kind),
            target: target_for_kind(kind).and_then(|target| target.hash()),
        }
    }

    /// The same notification, opening `target` instead of its kind's place.
    pub(super) fn at(mut self, target: NoticeTarget) -> Self {
        self.target = target.hash().or(self.target);
        self
    }

    /// A notice from the sidecar: worded by `notice_wording`, at its level,
    /// opening its target (else Connectors, as any plugin notification).
    pub(super) fn from_sidecar(
        kind: &'static str,
        notice: &SidecarNotice,
        lookup: impl Fn(&str) -> Option<String>,
    ) -> Self {
        let (title, body) = notice_wording(notice, lookup);
        let target = notice
            .target
            .as_ref()
            .and_then(NoticeTarget::hash)
            .or_else(|| target_for_kind(kind).and_then(|target| target.hash()));
        Self {
            kind,
            title,
            body,
            attention: attention_for_level(&notice.level),
            target,
        }
    }
}

/// The target of the last notification the person hasn't acted on, kept
/// for `UNSEEN_NOTICE_TTL`: reopening Maximal (the Dock, or the tray on
/// Windows and Linux) goes there instead of where it would open anyway.
/// Clicking a notification or opening Maximal takes it.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct RememberedTarget {
    target: Option<(String, Instant)>,
}

impl RememberedTarget {
    pub(super) fn remember(&mut self, hash: String, now: Instant) {
        self.target = Some((hash, now + UNSEEN_NOTICE_TTL));
    }

    /// The remembered target, if it hasn't expired; either way it is gone
    /// afterwards.
    pub(super) fn take(&mut self, now: Instant) -> Option<String> {
        self.target
            .take()
            .and_then(|(hash, until)| (now < until).then_some(hash))
    }

    pub(super) fn clear(&mut self) {
        self.target = None;
    }
}

/// Time reserved after native delivery for the result request to the sidecar.
pub(super) const TEST_REPORT_TIMEOUT: Duration = Duration::from_secs(5);

/// One extra second covers task scheduling and constructing the result request.
const TEST_HANDOFF_RESERVE: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct TestNotice<'a> {
    pub(super) id: &'a str,
    /// The sidecar's one absolute settlement deadline. Missing or malformed
    /// means the shell recognises the test but refuses to show it.
    pub(super) expires_at_ms: Option<u64>,
}

/// A test notice, if it is one and the id is safe in a URL path.
pub(super) fn test_notice(notice: &serde_json::Value) -> Option<TestNotice<'_>> {
    let field = |name: &str| notice.get(name).and_then(serde_json::Value::as_str);
    if field("plugin") != Some(TEST_NOTICE_SOURCE) || field("code") != Some(TEST_NOTICE_CODE) {
        return None;
    }
    let id = notice.pointer("/params/testId")?.as_str()?;
    let safe = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    safe.then(|| TestNotice {
        id,
        expires_at_ms: notice
            .pointer("/params/expiresAtMs")
            .and_then(serde_json::Value::as_str)
            .and_then(|value| value.parse().ok()),
    })
}

/// Whether there is enough of the sidecar's deadline left to complete the
/// plugin's bounded native delivery and report its result. If not, no OS post
/// starts, so a banner cannot arrive after the test has settled.
pub(super) fn test_has_delivery_budget(
    now_ms: u64,
    expires_at_ms: Option<u64>,
    max_show_wait: Duration,
) -> bool {
    let needed = max_show_wait + TEST_REPORT_TIMEOUT + TEST_HANDOFF_RESERVE;
    expires_at_ms.is_some_and(|expires| {
        u128::from(expires.saturating_sub(now_ms)) >= needed.as_millis()
    })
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
    fn a_test_never_outlives_its_deadline_waiting_for_permission() {
        assert!(!waits_for_permission("test"));
        for kind in ["sign-in", "started", "stopped", "plugin"] {
            assert!(waits_for_permission(kind), "{kind}");
        }
    }

    #[test]
    fn the_choke_point_honours_the_switch_before_and_after_preparation() {
        use tauri_plugin_native_notify::Delivery as Os;
        let shown = || Os::Shown { id: "a".into() };
        let enabled = std::cell::Cell::new(false);
        let prepared = std::cell::Cell::new(false);
        let posted = std::cell::Cell::new(false);
        let deliver_now = || {
            tauri::async_runtime::block_on(deliver(
                || enabled.get(),
                || async { prepared.set(true) },
                || async {
                    posted.set(true);
                    shown()
                },
            ))
        };

        assert_eq!(deliver_now(), Delivery::Off);
        assert!(!prepared.get(), "off skips permission preparation");
        assert!(!posted.get());

        enabled.set(true);
        assert_eq!(deliver_now(), Delivery::Os(shown()));
        assert!(prepared.get());
        assert!(posted.get());

        prepared.set(false);
        posted.set(false);
        let switched_off = tauri::async_runtime::block_on(deliver(
            || enabled.get(),
            || async {
                prepared.set(true);
                enabled.set(false);
            },
            || async {
                posted.set(true);
                shown()
            },
        ));
        assert_eq!(switched_off, Delivery::Off);
        assert!(prepared.get());
        assert!(!posted.get(), "turning the switch off prevents the OS call");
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
        let hash = |kind: &str| target_for_kind(kind).and_then(|target| target.hash());
        assert_eq!(hash("test").as_deref(), Some("appearance?focus=notifications"));
        assert_eq!(hash("sign-in").as_deref(), Some("account"));
        assert_eq!(hash("rejection").as_deref(), Some("account"));
        assert_eq!(hash("plugin").as_deref(), Some("connectors"));
        assert_eq!(hash("update").as_deref(), Some("system"));
        assert_eq!(hash("working").as_deref(), Some("apps"));
        assert_eq!(hash("startup"), None);
        assert_eq!(hash(""), None);
        assert_eq!(hash("restarted").as_deref(), Some("diagnostics"));
        assert_eq!(
            hash("claude-code-revert").as_deref(),
            Some("apps?focus=claude-code")
        );
        assert_eq!(hash("stopped"), None);
    }

    #[test]
    fn a_tray_action_s_failure_opens_where_its_request_is_answered() {
        let hash = |source: &str| NoticeTarget::for_attention_source(source).hash();
        assert_eq!(hash("figjam").as_deref(), Some("connectors/figjam"));
        assert_eq!(hash("budget").as_deref(), Some("rules"));
        let notice = OsNotice::of_kind("action-failed", "t".into(), "b".into())
            .at(NoticeTarget::for_attention_source("figjam"));
        assert_eq!(notice.target.as_deref(), Some("connectors/figjam"));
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
        let notice = |plugin: &str, code: &str, id: &str, expires: &str| serde_json::json!({
            "plugin": plugin,
            "code": code,
            "params": { "testId": id, "expiresAtMs": expires },
        });
        let id = "0b6f6c1e-5d1c-4a59-9a53-0c5f5d1f2a10";
        assert_eq!(
            test_notice(&notice("maximal", "notification-test", id, "31000")),
            Some(TestNotice {
                id,
                expires_at_ms: Some(31_000),
            })
        );
        assert_eq!(
            test_notice(&notice("maximal", "notification-test", id, "bad")),
            Some(TestNotice {
                id,
                expires_at_ms: None,
            })
        );
        assert_eq!(
            test_notice(&notice("figjam", "notification-test", id, "31000")),
            None
        );
        assert_eq!(
            test_notice(&notice("maximal", "connected", id, "31000")),
            None
        );
        assert_eq!(
            test_notice(&notice("maximal", "notification-test", "../x", "31000")),
            None
        );
        assert_eq!(
            test_notice(&notice("maximal", "notification-test", "", "31000")),
            None
        );
    }

    #[test]
    fn a_test_starts_only_with_the_full_delivery_and_report_budget() {
        let max_show = tauri_plugin_native_notify::MAX_SHOW_WAIT;
        assert!(test_has_delivery_budget(1_000, Some(27_000), max_show));
        assert!(!test_has_delivery_budget(1_000, Some(26_999), max_show));
        assert!(!test_has_delivery_budget(1_000, Some(900), max_show));
        assert!(!test_has_delivery_budget(1_000, None, max_show));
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
        assert!(!unseen.acknowledge(now + UNSEEN_NOTICE_TTL), "already expired");
    }

    #[test]
    fn only_a_new_request_counts_as_added() {
        assert!(attention_added::<u8>(&[], &[1]));
        assert!(attention_added(&[1], &[1, 2]));
        assert!(!attention_added(&[1, 2], &[1]));
        assert!(!attention_added(&[1], &[1]));
        assert!(!attention_added::<u8>(&[1], &[]));
    }

    fn target(path: &str, focus: Option<&str>, open: Option<&str>) -> NoticeTarget {
        NoticeTarget {
            surface: surface_of_section(path.split('/').next().unwrap_or_default()).into(),
            path: path.into(),
            focus: focus.map(Into::into),
            open: open.map(Into::into),
        }
    }

    #[test]
    fn a_target_becomes_the_hash_the_page_routes_on() {
        // The same cases as tests/notify-user.test.ts → targetHash.
        assert_eq!(
            target("connectors/figjam", None, Some("request")).hash().as_deref(),
            Some("connectors/figjam?open=request")
        );
        assert_eq!(
            target("rules", Some("daily cap/€"), None).hash().as_deref(),
            Some("rules?focus=daily%20cap%2F%E2%82%AC")
        );
        assert_eq!(
            target("models", Some("my-model:v1"), Some("detail")).hash().as_deref(),
            Some("models?focus=my-model%3Av1&open=detail")
        );
        assert_eq!(
            target("appearance", Some("notifications"), None).hash().as_deref(),
            Some("appearance?focus=notifications")
        );
    }

    #[test]
    fn a_malformed_target_has_no_hash() {
        let mut wrong_surface = target("rules", None, None);
        wrong_surface.surface = "settings".into();
        assert_eq!(wrong_surface.hash(), None);
        assert_eq!(target("connectors//x", None, None).hash(), None);
        assert_eq!(target("connectors/a b", None, None).hash(), None);
        assert_eq!(target("connectors/a?b", None, None).hash(), None);
        assert_eq!(target("account", None, Some("everything")).hash(), None);
        assert_eq!(target(&"a".repeat(600), None, None).hash(), None);
    }

    #[test]
    fn only_a_hash_the_shell_could_build_is_followed() {
        assert!(is_target_hash("connectors/figjam?open=request"));
        assert!(is_target_hash("rules?focus=daily%20cap"));
        assert!(!is_target_hash(""));
        assert!(!is_target_hash("account\";alert(1);\""));
        assert!(!is_target_hash("account#x"));
        assert!(!is_target_hash("a b"));
        assert!(!is_target_hash(&"a".repeat(600)));
    }

    #[test]
    fn a_sidecar_level_is_its_attention() {
        assert_eq!(
            attention_for_level("none"),
            NoticeAttention {
                level: Attention::None,
                badge: false
            }
        );
        assert_eq!(
            attention_for_level("informational"),
            NoticeAttention {
                level: Attention::Informational,
                badge: true
            }
        );
        assert_eq!(
            attention_for_level("critical"),
            NoticeAttention {
                level: Attention::Critical,
                badge: true
            }
        );
        assert_eq!(attention_for_level("loud").level, Attention::Informational);
    }

    fn notice(code: &str, params: &[(&str, &str)]) -> SidecarNotice {
        SidecarNotice {
            plugin: "figjam".into(),
            name: "FigJam".into(),
            code: code.into(),
            message: "English text.".into(),
            params: params
                .iter()
                .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                .collect(),
            level: "informational".into(),
            target: None,
        }
    }

    fn catalog(key: &str) -> Option<String> {
        match key {
            "native-notice-pair-title" => Some("{name} wants to pair".into()),
            "native-notice-pair-body" => Some("Panel {panel} on {board}.".into()),
            "native-notice-pair-body-short" => Some("Panel {panel}.".into()),
            "native-notice-half-title" => Some("Only a title".into()),
            _ => None,
        }
    }

    #[test]
    fn a_known_code_is_worded_from_the_catalog() {
        let full = notice("pair", &[("panel", "Board A"), ("board", "Q3")]);
        assert_eq!(
            notice_wording(&full, catalog),
            ("FigJam wants to pair".into(), "Panel Board A on Q3.".into())
        );
        // Without the optional param, the short body.
        let short = notice("pair", &[("panel", "Board A")]);
        assert_eq!(
            notice_wording(&short, catalog),
            ("FigJam wants to pair".into(), "Panel Board A.".into())
        );
    }

    #[test]
    fn an_unknown_code_falls_back_to_the_name_and_the_english_message() {
        assert_eq!(
            notice_wording(&notice("brand-new", &[]), catalog),
            ("FigJam".into(), "English text.".into())
        );
        // A code with a title but no body, or wording that names a param the
        // notice lacks, falls back the same way.
        assert_eq!(
            notice_wording(&notice("half", &[]), catalog),
            ("FigJam".into(), "English text.".into())
        );
        assert_eq!(
            notice_wording(&notice("pair", &[]), catalog),
            ("FigJam".into(), "English text.".into())
        );
        let mut nameless = notice("brand-new", &[]);
        nameless.name = " ".into();
        assert_eq!(notice_wording(&nameless, catalog).0, "Maximal");
    }

    #[test]
    fn a_sidecar_notice_parses_from_the_wire() {
        let notice: SidecarNotice = serde_json::from_value(serde_json::json!({
            "plugin": "budget",
            "name": "Rules",
            "code": "rule-ask",
            "message": "m",
            "params": { "rule": "daily" },
            "level": "critical",
            "target": { "surface": "rules", "path": "rules", "focus": "daily" }
        }))
        .unwrap();
        assert_eq!(notice.level, "critical");
        assert_eq!(
            notice.target.and_then(|target| target.hash()).as_deref(),
            Some("rules?focus=daily")
        );
    }

    #[test]
    fn a_remembered_target_lasts_until_taken_or_expired() {
        let now = Instant::now();
        let mut remembered = RememberedTarget::default();
        assert_eq!(remembered.take(now), None);
        remembered.remember("rules?focus=a".into(), now);
        assert_eq!(remembered.take(now).as_deref(), Some("rules?focus=a"));
        assert_eq!(remembered.take(now), None, "taken once");
        remembered.remember("rules?focus=a".into(), now);
        assert_eq!(remembered.take(now + UNSEEN_NOTICE_TTL), None, "expired");
        remembered.remember("rules?focus=a".into(), now);
        remembered.clear();
        assert_eq!(remembered.take(now), None);
    }
}
