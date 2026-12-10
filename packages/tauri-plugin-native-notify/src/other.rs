//! Windows and Linux: tauri-plugin-notification (WinRT toasts with its AUMID
//! handling; D-Bus). It can't read the OS's permission or learn what became
//! of a notification, so this reports only what it knows: `Sent` when the
//! plugin took it.

use tauri::{AppHandle, Runtime};
use tauri_plugin_notification::NotificationExt;

use crate::model::{Availability, Delivery, Notice, Permission};

pub(crate) fn availability() -> Availability {
    Availability::Available
}

pub(crate) async fn permission() -> Result<Permission, String> {
    Ok(Permission::UNKNOWN)
}

pub(crate) async fn request_permission() -> Result<Permission, String> {
    Ok(Permission::UNKNOWN)
}

pub(crate) async fn show<R: Runtime>(app: &AppHandle<R>, notice: Notice) -> Delivery {
    match app
        .notification()
        .builder()
        .title(notice.title)
        .body(notice.body)
        .show()
    {
        Ok(()) => Delivery::Sent,
        Err(error) => Delivery::Failed {
            reason: error.to_string(),
        },
    }
}
