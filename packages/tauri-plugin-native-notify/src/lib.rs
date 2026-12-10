//! Maximal's OS notifications, behind one API on every desktop platform.
//!
//! - **macOS:** `UNUserNotificationCenter` (objc2-user-notifications). It
//!   reads the real authorization and alert settings, asks for permission
//!   only when told to, reports what became of each post (`Delivery`), shows
//!   banners while the app is frontmost, and routes clicks to the app
//!   (`NativeNotify::on_activated`). It needs an app bundle: an unbundled
//!   development binary is `Availability::Unavailable` and posts nothing.
//! - **Windows and Linux:** `tauri-plugin-notification`, registered by this
//!   plugin. Those platforms report `Delivery::Sent` (handed over, outcome
//!   unknown) and an unknown permission.
//!
//! Rust-only: no JS API, commands or permissions.
//!
//! ```ignore
//! tauri::Builder::default().plugin(tauri_plugin_native_notify::init())
//! ```

mod activation;
#[cfg(target_os = "macos")]
mod macos;
mod model;
#[cfg(not(target_os = "macos"))]
mod other;

use std::marker::PhantomData;
use std::sync::Arc;
use std::time::Duration;

use tauri::plugin::Plugin;
use tauri::{AppHandle, Manager, Runtime};

#[cfg(target_os = "macos")]
use macos as backend;
#[cfg(not(target_os = "macos"))]
use other as backend;

pub use model::{
    Activation, ActivationAction, AlertStyle, Authorization, Availability, Delivery, Notice,
    Permission, QuietReason, Setting,
};

/// The longest `show` waits for its bounded OS reads and post acknowledgement.
/// The macOS backend performs two sequential ten-second operations; other
/// platforms complete sooner.
pub const MAX_SHOW_WAIT: Duration = Duration::from_secs(20);

/// The plugin. Register it with `tauri::Builder::plugin`; it does its setup
/// while the app is built, before the app finishes launching.
pub struct NativeNotifyPlugin<R: Runtime> {
    #[cfg(not(target_os = "macos"))]
    os: tauri::plugin::TauriPlugin<R>,
    runtime: PhantomData<fn() -> R>,
}

pub fn init<R: Runtime>() -> NativeNotifyPlugin<R> {
    NativeNotifyPlugin {
        #[cfg(not(target_os = "macos"))]
        os: tauri_plugin_notification::init(),
        runtime: PhantomData,
    }
}

impl<R: Runtime> Plugin<R> for NativeNotifyPlugin<R> {
    fn name(&self) -> &'static str {
        "native-notify"
    }

    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        _config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        // Elsewhere the official plugin does the work. It is initialised
        // here rather than registered beside this one, so an app registers
        // one plugin on every platform. Its webview script and commands
        // aren't installed: nothing in a webview uses them.
        #[cfg(not(target_os = "macos"))]
        self.os.initialize(app, serde_json::Value::Null)?;
        // The delegate must be in place before the app finishes launching,
        // so a click that launched the app is delivered to it.
        #[cfg(target_os = "macos")]
        match macos::availability() {
            Availability::Available => macos::install_delegate(),
            Availability::Unavailable { reason } => {
                eprintln!("[native-notify] notifications are unavailable: {reason}");
            }
        }
        app.manage(NativeNotify { app: app.clone() });
        Ok(())
    }
}

/// The app's notifications. Reach it with `NativeNotifyExt::native_notify`.
pub struct NativeNotify<R: Runtime> {
    app: AppHandle<R>,
}

impl<R: Runtime> NativeNotify<R> {
    /// Whether this process can post at all.
    pub fn availability(&self) -> Availability {
        backend::availability()
    }

    /// The OS's permission, read now (`Permission::UNKNOWN` where the
    /// platform can't say).
    pub async fn permission(&self) -> Result<Permission, String> {
        backend::permission().await
    }

    /// Ask the OS for permission, then read it. macOS shows its prompt only
    /// while the status is not determined, and this waits for the person's
    /// answer; afterwards it returns at once.
    pub async fn request_permission(&self) -> Result<Permission, String> {
        backend::request_permission().await
    }

    /// Show one notification and report what became of it. Never asks for
    /// permission: a post while macOS hasn't asked is `Blocked`.
    pub async fn show(&self, notice: Notice) -> Delivery {
        #[cfg(target_os = "macos")]
        return macos::show(notice).await;
        #[cfg(not(target_os = "macos"))]
        return other::show(&self.app, notice).await;
    }

    /// Call `handler` whenever the person acts on one of the app's
    /// notifications (macOS). One handler per process; a later call
    /// replaces it. A click that arrived before this is held for
    /// `take_launch_activation`.
    pub fn on_activated(&self, handler: impl Fn(&AppHandle<R>, Activation) + Send + Sync + 'static) {
        let app = self.app.clone();
        activation::lock().set_handler(Arc::new(move |activation| handler(&app, activation)));
    }

    /// The activation that arrived before `on_activated` was called, such as
    /// the click that launched the app.
    pub fn take_launch_activation(&self) -> Option<Activation> {
        activation::lock().take_held()
    }
}

pub trait NativeNotifyExt<R: Runtime> {
    fn native_notify(&self) -> &NativeNotify<R>;
}

impl<R: Runtime, T: Manager<R>> NativeNotifyExt<R> for T {
    fn native_notify(&self) -> &NativeNotify<R> {
        self.state::<NativeNotify<R>>().inner()
    }
}
