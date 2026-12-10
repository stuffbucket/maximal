//! Keeps Rust panics from unwinding into Objective-C (or other foreign) frames.
//!
//! On macOS several Tauri callbacks run inside an AppKit or WebKit callback
//! that nothing catches: `setup` (tao's `applicationDidFinishLaunching:`),
//! `RunEvent::Reopen` (`applicationShouldHandleReopen:`) and `on_page_load`
//! (wry's `webView:didFinishNavigation:`). A panic there unwinds through
//! Objective-C, which is undefined behavior. `guard_objc_boundary` catches it,
//! logs it, and returns a fallback instead.

use std::any::Any;
use std::panic::{catch_unwind, AssertUnwindSafe};

/// Run `f`, and if it panics, log `[shell] <name> panicked: <message>` and
/// return `fallback`. The default panic hook has already printed the panic
/// and its location to stderr by the time this logs.
pub(crate) fn guard_objc_boundary<T>(name: &str, fallback: T, f: impl FnOnce() -> T) -> T {
    guard_with_log(name, fallback, f, |line| eprintln!("{line}"))
}

fn guard_with_log<T>(name: &str, fallback: T, f: impl FnOnce() -> T, log: impl FnOnce(&str)) -> T {
    match catch_unwind(AssertUnwindSafe(f)) {
        Ok(value) => value,
        Err(payload) => {
            log(&format!(
                "[shell] {name} panicked: {}",
                panic_message(payload.as_ref())
            ));
            fallback
        }
    }
}

fn panic_message(payload: &(dyn Any + Send)) -> &str {
    if let Some(message) = payload.downcast_ref::<&'static str>() {
        message
    } else if let Some(message) = payload.downcast_ref::<String>() {
        message
    } else {
        "a non-string panic payload"
    }
}

#[cfg(test)]
mod tests {
    use super::{guard_objc_boundary, guard_with_log};

    #[test]
    fn returns_the_closure_value_when_it_does_not_panic() {
        let mut logged = Vec::new();
        let value = guard_with_log("reopen", 0, || 7, |line| logged.push(line.to_string()));
        assert_eq!(value, 7);
        assert!(logged.is_empty());
    }

    #[test]
    fn returns_the_fallback_and_logs_a_str_panic() {
        let mut logged = Vec::new();
        let value = guard_with_log(
            "reopen",
            -1,
            || -> i32 { panic!("boom") },
            |line| logged.push(line.to_string()),
        );
        assert_eq!(value, -1);
        assert_eq!(logged, ["[shell] reopen panicked: boom"]);
    }

    #[test]
    fn logs_a_formatted_panic_message() {
        let mut logged = Vec::new();
        let value = guard_with_log(
            "page load",
            Err("panicked".to_string()),
            || -> Result<(), String> { panic!("window {} gone", 3) },
            |line| logged.push(line.to_string()),
        );
        assert_eq!(value, Err("panicked".to_string()));
        assert_eq!(logged, ["[shell] page load panicked: window 3 gone"]);
    }

    #[test]
    fn names_a_non_string_payload() {
        let mut logged = Vec::new();
        guard_with_log(
            "setup",
            (),
            || std::panic::panic_any(42_u8),
            |line| logged.push(line.to_string()),
        );
        assert_eq!(
            logged,
            ["[shell] setup panicked: a non-string panic payload"]
        );
    }

    #[test]
    fn the_public_guard_returns_its_fallback() {
        assert!(!guard_objc_boundary("setup", false, || panic!("boom")));
    }
}
