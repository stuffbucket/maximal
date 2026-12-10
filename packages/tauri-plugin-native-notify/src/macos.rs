//! macOS: UNUserNotificationCenter.
//!
//! Every call first needs `availability()` to be `Available`:
//! `currentNotificationCenter` raises outside an app bundle. Completion
//! handlers become `oneshot` channels, so no call blocks a thread; the OS
//! objects never cross an `.await`.

use std::path::Path;
use std::ptr::NonNull;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AllocAnyThread};
use objc2_foundation::{NSBundle, NSDictionary, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
    UNNotificationDefaultActionIdentifier, UNNotificationDismissActionIdentifier,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};
use tokio::sync::oneshot;

use crate::activation;
use crate::model::{
    delivery_after_post, is_app_bundle_path, refuse_before_posting, request_outcome, Activation,
    ActivationAction, AlertStyle, Authorization, Availability, Delivery, Notice, Permission,
    PostError, Setting,
};

/// How long to wait for an answer that doesn't depend on the person.
const OS_ANSWER_TIMEOUT: Duration = Duration::from_secs(10);

/// Whether this process is an app bundle macOS can attribute notifications
/// to. It can't change while the process runs, so it is read once.
pub(crate) fn availability() -> Availability {
    static AVAILABILITY: OnceLock<Availability> = OnceLock::new();
    AVAILABILITY
        .get_or_init(|| {
            let bundle = NSBundle::mainBundle();
            let path = bundle.bundlePath().to_string();
            if !is_app_bundle_path(Path::new(&path)) {
                return Availability::Unavailable {
                    reason: format!(
                        "not running from an app bundle ({path}); macOS notifications need the \
                         bundled app (bun run app:build:test)"
                    ),
                };
            }
            if bundle.bundleIdentifier().is_none() {
                return Availability::Unavailable {
                    reason: format!("the app bundle at {path} has no bundle identifier"),
                };
            }
            Availability::Available
        })
        .clone()
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and this class
    // doesn't implement Drop.
    #[unsafe(super(NSObject))]
    #[name = "MaximalNativeNotifyDelegate"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Present banners while the app is frontmost too. Without this
        /// macOS files them silently into Notification Center, which is
        /// exactly when Settings' test button is pressed.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion_handler: &block2::DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            completion_handler.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }

        /// The person clicked (or otherwise answered) a notification,
        /// including one that launched the app.
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion_handler: &block2::DynBlock<dyn Fn()>,
        ) {
            // A panic must not unwind through UserNotifications' Objective-C
            // frames: the shell's handler can open windows inline here, and
            // reading the response crosses back into Objective-C too.
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                activation::dispatch(activation_from(response))
            }))
            .is_err()
            {
                eprintln!("[native-notify] notification click handler panicked");
            }
            completion_handler.call(());
        }
    }
);

impl Delegate {
    fn new() -> Retained<Self> {
        let this = Self::alloc().set_ivars(());
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

fn activation_from(response: &UNNotificationResponse) -> Activation {
    let request = response.notification().request();
    let identifier = response.actionIdentifier().to_string();
    // SAFETY: framework-provided constant strings.
    let (default_id, dismiss_id) = unsafe {
        (
            UNNotificationDefaultActionIdentifier.to_string(),
            UNNotificationDismissActionIdentifier.to_string(),
        )
    };
    Activation {
        id: request.identifier().to_string(),
        kind: request.content().threadIdentifier().to_string(),
        target: target_from(&request.content().userInfo()),
        action: ActivationAction::from_identifier(&identifier, &default_id, &dismiss_id),
    }
}

/// The `userInfo` key a notice's target is kept under.
const TARGET_KEY: &str = "maximalTarget";

/// A notice's target, as the `userInfo` it is posted with.
fn user_info(target: &str) -> Retained<NSDictionary<NSString, NSString>> {
    let key = NSString::from_str(TARGET_KEY);
    let value = NSString::from_str(target);
    NSDictionary::from_slices(&[&*key], &[&*value])
}

/// The target a clicked notification was posted with, if any.
fn target_from(user_info: &NSDictionary) -> Option<String> {
    let key = NSString::from_str(TARGET_KEY);
    let key: &AnyObject = &key;
    let value = user_info.objectForKey(key)?;
    let value = value.downcast_ref::<NSString>()?;
    Some(value.to_string())
}

/// Set the delegate. Call once, as early as possible (before the app
/// finishes launching) so a click that launched the app reaches it. The
/// center holds its delegate weakly, so the delegate lives for the process.
pub(crate) fn install_delegate() {
    let delegate = Delegate::new();
    let center = UNUserNotificationCenter::currentNotificationCenter();
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    std::mem::forget(delegate);
}

/// A completion handler's value, sent once.
fn once<T: Send + 'static>() -> (impl Fn(T) + 'static, oneshot::Receiver<T>) {
    let (tx, rx) = oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let send = move |value: T| {
        if let Some(tx) = tx.lock().ok().and_then(|mut slot| slot.take()) {
            let _ = tx.send(value);
        }
    };
    (send, rx)
}

fn ask_settings() -> oneshot::Receiver<Permission> {
    let (send, rx) = once();
    let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        // SAFETY: the OS passes a valid settings object for the call.
        let settings = unsafe { settings.as_ref() };
        send(Permission {
            authorization: Authorization::from_raw(settings.authorizationStatus().0),
            alerts: Setting::from_raw(settings.alertSetting().0),
            alert_style: AlertStyle::from_raw(settings.alertStyle().0),
        });
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .getNotificationSettingsWithCompletionHandler(&block);
    rx
}

fn error_detail(error: &NSError) -> PostError {
    PostError {
        domain: error.domain().to_string(),
        code: error.code(),
        message: error.localizedDescription().to_string(),
    }
}

fn ask_authorization() -> oneshot::Receiver<Result<(), PostError>> {
    let (send, rx) = once();
    let block = RcBlock::new(move |_granted: Bool, error: *mut NSError| {
        // SAFETY: null or a valid error for the call.
        send(match unsafe { error.as_ref() } {
            Some(error) => Err(error_detail(error)),
            None => Ok(()),
        });
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &block,
        );
    rx
}

fn post(id: &str, notice: &Notice) -> oneshot::Receiver<Result<(), PostError>> {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(&notice.title));
    content.setBody(&NSString::from_str(&notice.body));
    content.setThreadIdentifier(&NSString::from_str(&notice.kind));
    if let Some(target) = &notice.target {
        let info = user_info(target);
        // SAFETY: `userInfo` holds property-list values; this is a dictionary
        // of one string keyed by a string, which is one.
        unsafe { content.setUserInfo(info.cast_unchecked::<AnyObject, AnyObject>()) };
    }
    if notice.sound {
        content.setSound(Some(&UNNotificationSound::defaultSound()));
    }
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
        &NSString::from_str(id),
        &content,
        None,
    );
    let (send, rx) = once();
    let block = RcBlock::new(move |error: *mut NSError| {
        // SAFETY: null or a valid error for the call.
        send(match unsafe { error.as_ref() } {
            Some(error) => Err(error_detail(error)),
            None => Ok(()),
        });
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .addNotificationRequest_withCompletionHandler(&request, Some(&block));
    rx
}

async fn answer<T>(rx: oneshot::Receiver<T>, timeout: Option<Duration>) -> Result<T, String> {
    let received = match timeout {
        Some(limit) => tokio::time::timeout(limit, rx)
            .await
            .map_err(|_| "macOS didn't answer".to_string())?,
        None => rx.await,
    };
    received.map_err(|_| "macOS dropped the request".to_string())
}

pub(crate) async fn permission() -> Result<Permission, String> {
    if let Availability::Unavailable { reason } = availability() {
        return Err(reason);
    }
    answer(ask_settings(), Some(OS_ANSWER_TIMEOUT)).await
}

/// Ask the OS; the prompt shows only while the status is not determined,
/// and this waits for the person's answer.
pub(crate) async fn request_permission() -> Result<Permission, String> {
    if let Availability::Unavailable { reason } = availability() {
        return Err(reason);
    }
    let answer = answer(ask_authorization(), None).await?;
    let permission = permission().await?;
    request_outcome(answer, permission)
}

fn next_id(kind: &str) -> String {
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    format!("{kind}-{millis}-{n}")
}

pub(crate) async fn show(notice: Notice) -> Delivery {
    if let Availability::Unavailable { reason } = availability() {
        return Delivery::Unavailable { reason };
    }
    let permission = match answer(ask_settings(), Some(OS_ANSWER_TIMEOUT)).await {
        Ok(permission) => permission,
        Err(reason) => return Delivery::Failed { reason },
    };
    if let Some(refused) = refuse_before_posting(&permission) {
        return refused;
    }
    let id = next_id(&notice.kind);
    match answer(post(&id, &notice), Some(OS_ANSWER_TIMEOUT)).await {
        Ok(answer) => delivery_after_post(id, &permission, answer),
        Err(reason) => Delivery::Failed { reason },
    }
}
