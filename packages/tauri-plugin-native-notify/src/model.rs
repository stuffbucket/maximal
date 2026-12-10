//! The plugin's public types and the pure mappings from the OS's raw values
//! to them. Nothing here touches the OS, so it is tested on every platform;
//! only the macOS backend uses the mappings.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::path::Path;

/// Whether this process can post notifications at all.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Availability {
    Available,
    /// Nothing will be posted, and why (e.g. a development binary outside an
    /// app bundle, which macOS can't attribute notifications to).
    Unavailable { reason: String },
}

/// The OS's authorization for the app's notifications
/// (`UNAuthorizationStatus` on macOS).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Authorization {
    /// The app hasn't asked yet; the next request shows the OS prompt.
    NotDetermined,
    Denied,
    Authorized,
    /// Delivered quietly to Notification Center without asking.
    Provisional,
    /// Time-limited (App Clips); treated like `Authorized`.
    Ephemeral,
    /// The platform can't say (Windows, Linux), or a value this crate
    /// doesn't know.
    Unknown,
}

impl Authorization {
    /// `UNAuthorizationStatus`'s raw value.
    pub fn from_raw(raw: isize) -> Self {
        match raw {
            0 => Self::NotDetermined,
            1 => Self::Denied,
            2 => Self::Authorized,
            3 => Self::Provisional,
            4 => Self::Ephemeral,
            _ => Self::Unknown,
        }
    }

    /// Whether the OS accepts a notification from the app.
    pub fn allows_posting(self) -> bool {
        matches!(self, Self::Authorized | Self::Provisional | Self::Ephemeral)
    }
}

/// One of the app's notification settings (`UNNotificationSetting`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Setting {
    NotSupported,
    Disabled,
    Enabled,
    Unknown,
}

impl Setting {
    pub fn from_raw(raw: isize) -> Self {
        match raw {
            0 => Self::NotSupported,
            1 => Self::Disabled,
            2 => Self::Enabled,
            _ => Self::Unknown,
        }
    }
}

/// How the OS shows the app's alerts (`UNAlertStyle`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlertStyle {
    /// Notification Center only, no banner.
    None,
    Banner,
    Alert,
    Unknown,
}

impl AlertStyle {
    pub fn from_raw(raw: isize) -> Self {
        match raw {
            0 => Self::None,
            1 => Self::Banner,
            2 => Self::Alert,
            _ => Self::Unknown,
        }
    }
}

/// The OS's answer about the app's notifications.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Permission {
    pub authorization: Authorization,
    /// Whether alerts (banners) are on.
    pub alerts: Setting,
    pub alert_style: AlertStyle,
}

impl Permission {
    /// What a platform that can't read its permission reports.
    pub const UNKNOWN: Self = Self {
        authorization: Authorization::Unknown,
        alerts: Setting::Unknown,
        alert_style: AlertStyle::Unknown,
    };

    /// Why a notification the OS accepts would arrive without a banner or
    /// alert; `None` when it would show one (or nobody can say).
    pub fn quiet_reason(&self) -> Option<QuietReason> {
        if self.authorization == Authorization::Provisional {
            Some(QuietReason::Provisional)
        } else if self.alerts == Setting::Disabled {
            Some(QuietReason::AlertsOff)
        } else if self.alert_style == AlertStyle::None {
            Some(QuietReason::NoAlertStyle)
        } else {
            None
        }
    }
}

/// Why a notification arrived without a banner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum QuietReason {
    /// Provisional authorization: Notification Center only.
    Provisional,
    /// The app's alerts are switched off in the OS's settings.
    AlertsOff,
    /// The app's alert style is "None".
    NoAlertStyle,
}

/// One notification to show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notice {
    /// What the notification is about (e.g. `sign-in`, `test`). It comes back
    /// in the `Activation` when the person clicks it, and groups
    /// notifications of one kind together (macOS thread identifier).
    pub kind: String,
    pub title: String,
    pub body: String,
    pub sound: bool,
    /// Where a click should take the app (an app-defined string, such as a
    /// location hash). It comes back in the `Activation`, even when the click
    /// launches the app (macOS keeps it in the notification's `userInfo`).
    pub target: Option<String>,
}

/// What became of one notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delivery {
    /// The OS accepted it and presents it as a banner or alert.
    Shown { id: String },
    /// Handed to the OS, which doesn't say what it did with it (Windows,
    /// Linux).
    Sent,
    /// The OS accepted it, but it arrives without a banner.
    Quiet { id: String, reason: QuietReason },
    /// The OS doesn't allow the app's notifications (denied, or not asked
    /// yet); nothing was shown.
    Blocked { authorization: Authorization },
    /// The OS refused it, or didn't answer.
    Failed { reason: String },
    /// This process can't post notifications (see `Availability`).
    Unavailable { reason: String },
}

/// An error the OS returned for a post (`NSError`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PostError {
    pub domain: String,
    pub code: isize,
    pub message: String,
}

/// `UNErrorDomain` and its "notifications are not allowed" code.
pub const UN_ERROR_DOMAIN: &str = "UNErrorDomain";
pub const UN_ERROR_NOT_ALLOWED: isize = 1;

/// The outcome a post can be decided on before posting: blocked when the
/// OS's permission doesn't allow it. Posting anyway would be dropped, or,
/// before the app has asked, could be held behind the OS's prompt.
pub fn refuse_before_posting(permission: &Permission) -> Option<Delivery> {
    match permission.authorization {
        Authorization::NotDetermined | Authorization::Denied => Some(Delivery::Blocked {
            authorization: permission.authorization,
        }),
        _ => None,
    }
}

/// The outcome of a post the OS answered: its error if any, else shown or
/// quiet by the permission read just before.
pub fn delivery_after_post(
    id: String,
    permission: &Permission,
    answer: Result<(), PostError>,
) -> Delivery {
    match answer {
        Err(error) if error.domain == UN_ERROR_DOMAIN && error.code == UN_ERROR_NOT_ALLOWED => {
            Delivery::Blocked {
                authorization: Authorization::Denied,
            }
        }
        Err(error) => Delivery::Failed {
            reason: format!("{} ({} {})", error.message, error.domain, error.code),
        },
        Ok(()) => match permission.quiet_reason() {
            Some(reason) => Delivery::Quiet { id, reason },
            None => Delivery::Shown { id },
        },
    }
}

/// What a permission request reports, given the OS's answer to it and the
/// permission read afterwards. A person who declines is answered with
/// "not allowed" too, and that is not an error: the permission says
/// denied. "Not allowed" while the permission is still not determined
/// means macOS refused to ask at all, which it does for an app without a
/// valid code signature (a linker-only ad-hoc signature isn't enough).
pub fn request_outcome(
    answer: Result<(), PostError>,
    permission: Permission,
) -> Result<Permission, String> {
    match answer {
        Ok(()) => Ok(permission),
        Err(error) if error.domain == UN_ERROR_DOMAIN && error.code == UN_ERROR_NOT_ALLOWED => {
            if permission.authorization == Authorization::NotDetermined {
                Err(format!(
                    "macOS refused to ask for permission ({}); the app bundle needs a valid \
                     code signature",
                    error.message
                ))
            } else {
                Ok(permission)
            }
        }
        Err(error) => Err(format!(
            "{} ({} {})",
            error.message, error.domain, error.code
        )),
    }
}

/// What the person did with a notification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ActivationAction {
    /// Clicked it.
    Default,
    /// Dismissed it (only reported for categories that ask for it).
    Dismiss,
    Custom(String),
}

impl ActivationAction {
    /// The response's action identifier, given the OS's identifiers for the
    /// default and dismiss actions.
    pub fn from_identifier(identifier: &str, default_id: &str, dismiss_id: &str) -> Self {
        if identifier == default_id {
            Self::Default
        } else if identifier == dismiss_id {
            Self::Dismiss
        } else {
            Self::Custom(identifier.to_owned())
        }
    }
}

/// The person acted on one of the app's notifications.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Activation {
    pub id: String,
    /// The `Notice::kind` it was posted with.
    pub kind: String,
    /// The `Notice::target` it was posted with.
    pub target: Option<String>,
    pub action: ActivationAction,
}

/// Whether `bundle_path` (`NSBundle.mainBundle.bundlePath`) is an app bundle.
/// An unbundled binary's main bundle is the directory holding it, and
/// `bundleIdentifier` alone can't tell: a development binary may embed an
/// Info.plist, and a swizzle can fake it.
pub fn is_app_bundle_path(bundle_path: &Path) -> bool {
    bundle_path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("app"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorization_maps_every_status() {
        assert_eq!(Authorization::from_raw(0), Authorization::NotDetermined);
        assert_eq!(Authorization::from_raw(1), Authorization::Denied);
        assert_eq!(Authorization::from_raw(2), Authorization::Authorized);
        assert_eq!(Authorization::from_raw(3), Authorization::Provisional);
        assert_eq!(Authorization::from_raw(4), Authorization::Ephemeral);
        assert_eq!(Authorization::from_raw(5), Authorization::Unknown);
        assert_eq!(Authorization::from_raw(-1), Authorization::Unknown);
    }

    #[test]
    fn only_granted_statuses_allow_posting() {
        assert!(Authorization::Authorized.allows_posting());
        assert!(Authorization::Provisional.allows_posting());
        assert!(Authorization::Ephemeral.allows_posting());
        assert!(!Authorization::NotDetermined.allows_posting());
        assert!(!Authorization::Denied.allows_posting());
        assert!(!Authorization::Unknown.allows_posting());
    }

    #[test]
    fn settings_and_alert_styles_map() {
        assert_eq!(Setting::from_raw(0), Setting::NotSupported);
        assert_eq!(Setting::from_raw(1), Setting::Disabled);
        assert_eq!(Setting::from_raw(2), Setting::Enabled);
        assert_eq!(Setting::from_raw(9), Setting::Unknown);
        assert_eq!(AlertStyle::from_raw(0), AlertStyle::None);
        assert_eq!(AlertStyle::from_raw(1), AlertStyle::Banner);
        assert_eq!(AlertStyle::from_raw(2), AlertStyle::Alert);
        assert_eq!(AlertStyle::from_raw(3), AlertStyle::Unknown);
    }

    fn permission(authorization: Authorization, alerts: Setting, style: AlertStyle) -> Permission {
        Permission {
            authorization,
            alerts,
            alert_style: style,
        }
    }

    #[test]
    fn quiet_when_provisional_alerts_off_or_no_style() {
        let banner = permission(Authorization::Authorized, Setting::Enabled, AlertStyle::Banner);
        assert_eq!(banner.quiet_reason(), None);
        assert_eq!(
            permission(Authorization::Authorized, Setting::Enabled, AlertStyle::Alert).quiet_reason(),
            None
        );
        assert_eq!(
            permission(Authorization::Provisional, Setting::Enabled, AlertStyle::Banner)
                .quiet_reason(),
            Some(QuietReason::Provisional)
        );
        assert_eq!(
            permission(Authorization::Authorized, Setting::Disabled, AlertStyle::Banner)
                .quiet_reason(),
            Some(QuietReason::AlertsOff)
        );
        assert_eq!(
            permission(Authorization::Authorized, Setting::Enabled, AlertStyle::None)
                .quiet_reason(),
            Some(QuietReason::NoAlertStyle)
        );
        assert_eq!(Permission::UNKNOWN.quiet_reason(), None);
    }

    #[test]
    fn not_asked_or_denied_is_blocked_before_posting() {
        let ask = permission(Authorization::NotDetermined, Setting::Enabled, AlertStyle::Banner);
        assert_eq!(
            refuse_before_posting(&ask),
            Some(Delivery::Blocked {
                authorization: Authorization::NotDetermined
            })
        );
        let denied = permission(Authorization::Denied, Setting::Disabled, AlertStyle::Banner);
        assert_eq!(
            refuse_before_posting(&denied),
            Some(Delivery::Blocked {
                authorization: Authorization::Denied
            })
        );
        for allowed in [
            Authorization::Authorized,
            Authorization::Provisional,
            Authorization::Ephemeral,
            Authorization::Unknown,
        ] {
            let p = permission(allowed, Setting::Enabled, AlertStyle::Banner);
            assert_eq!(refuse_before_posting(&p), None, "{allowed:?}");
        }
    }

    #[test]
    fn an_accepted_post_is_shown_or_quiet_by_the_settings() {
        let banner = permission(Authorization::Authorized, Setting::Enabled, AlertStyle::Banner);
        assert_eq!(
            delivery_after_post("a".into(), &banner, Ok(())),
            Delivery::Shown { id: "a".into() }
        );
        let off = permission(Authorization::Authorized, Setting::Disabled, AlertStyle::Banner);
        assert_eq!(
            delivery_after_post("b".into(), &off, Ok(())),
            Delivery::Quiet {
                id: "b".into(),
                reason: QuietReason::AlertsOff
            }
        );
    }

    #[test]
    fn os_errors_map_to_blocked_or_failed_with_the_detail() {
        let banner = permission(Authorization::Authorized, Setting::Enabled, AlertStyle::Banner);
        let not_allowed = PostError {
            domain: UN_ERROR_DOMAIN.into(),
            code: UN_ERROR_NOT_ALLOWED,
            message: "Notifications are not allowed for this application".into(),
        };
        assert_eq!(
            delivery_after_post("a".into(), &banner, Err(not_allowed)),
            Delivery::Blocked {
                authorization: Authorization::Denied
            }
        );
        let other = PostError {
            domain: UN_ERROR_DOMAIN.into(),
            code: 1401,
            message: "No content".into(),
        };
        assert_eq!(
            delivery_after_post("a".into(), &banner, Err(other)),
            Delivery::Failed {
                reason: "No content (UNErrorDomain 1401)".into()
            }
        );
        let foreign = PostError {
            domain: "NSCocoaErrorDomain".into(),
            code: 1,
            message: "Something".into(),
        };
        assert!(matches!(
            delivery_after_post("a".into(), &banner, Err(foreign)),
            Delivery::Failed { .. }
        ));
    }

    #[test]
    fn a_declined_request_is_not_an_error_but_a_refusal_to_ask_is() {
        let not_allowed = || PostError {
            domain: UN_ERROR_DOMAIN.into(),
            code: UN_ERROR_NOT_ALLOWED,
            message: "Notifications are not allowed for this application".into(),
        };
        let denied = permission(Authorization::Denied, Setting::Disabled, AlertStyle::Banner);
        assert_eq!(request_outcome(Err(not_allowed()), denied), Ok(denied));
        let allowed = permission(Authorization::Authorized, Setting::Enabled, AlertStyle::Banner);
        assert_eq!(request_outcome(Ok(()), allowed), Ok(allowed));
        let unasked = permission(
            Authorization::NotDetermined,
            Setting::NotSupported,
            AlertStyle::None,
        );
        let refused = request_outcome(Err(not_allowed()), unasked).unwrap_err();
        assert!(refused.contains("code signature"), "{refused}");
        let other = PostError {
            domain: "NSCocoaErrorDomain".into(),
            code: 4097,
            message: "connection interrupted".into(),
        };
        assert_eq!(
            request_outcome(Err(other), denied),
            Err("connection interrupted (NSCocoaErrorDomain 4097)".into())
        );
    }

    #[test]
    fn activation_actions_map() {
        let default_id = "com.apple.UNNotificationDefaultActionIdentifier";
        let dismiss_id = "com.apple.UNNotificationDismissActionIdentifier";
        assert_eq!(
            ActivationAction::from_identifier(default_id, default_id, dismiss_id),
            ActivationAction::Default
        );
        assert_eq!(
            ActivationAction::from_identifier(dismiss_id, default_id, dismiss_id),
            ActivationAction::Dismiss
        );
        assert_eq!(
            ActivationAction::from_identifier("open", default_id, dismiss_id),
            ActivationAction::Custom("open".into())
        );
    }

    #[test]
    fn only_an_app_bundle_counts() {
        assert!(is_app_bundle_path(Path::new("/Applications/Maximal.app")));
        assert!(is_app_bundle_path(Path::new(
            "/Users/x/target/release/bundle/macos/Maximal Test.app"
        )));
        assert!(is_app_bundle_path(Path::new("/x/Outer.app/Contents/Helpers/Inner.APP")));
        assert!(!is_app_bundle_path(Path::new("/x/shell/src-tauri/target/debug")));
        assert!(!is_app_bundle_path(Path::new("/x/Maximal.app/Contents/MacOS")));
        assert!(!is_app_bundle_path(Path::new("")));
    }
}
