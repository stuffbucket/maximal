//! Routing the person's clicks to the app: to its handler once one is set,
//! held until then (a click that launched the app arrives before the app's
//! setup has registered a handler).

use std::sync::{Arc, Mutex};

use crate::model::Activation;

pub(crate) type Handler = Arc<dyn Fn(Activation) + Send + Sync>;

#[derive(Default)]
pub(crate) struct Activations {
    handler: Option<Handler>,
    /// The latest activation that arrived with no handler set.
    held: Option<Activation>,
}

impl Activations {
    pub(crate) fn set_handler(&mut self, handler: Handler) {
        self.handler = Some(handler);
    }

    pub(crate) fn take_held(&mut self) -> Option<Activation> {
        self.held.take()
    }

    /// The handler to call for `activation`, or none when it was held.
    /// The caller calls it after releasing the lock, so a handler may use
    /// this state again.
    pub(crate) fn route(&mut self, activation: Activation) -> Option<(Handler, Activation)> {
        match &self.handler {
            Some(handler) => Some((handler.clone(), activation)),
            None => {
                self.held = Some(activation);
                None
            }
        }
    }
}

/// Process-wide: the OS calls one delegate per process.
pub(crate) static ACTIVATIONS: Mutex<Activations> = Mutex::new(Activations {
    handler: None,
    held: None,
});

pub(crate) fn lock() -> std::sync::MutexGuard<'static, Activations> {
    ACTIVATIONS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Deliver one activation from the OS.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(crate) fn dispatch(activation: Activation) {
    let routed = lock().route(activation);
    if let Some((handler, activation)) = routed {
        handler(activation);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::ActivationAction;

    fn click(id: &str) -> Activation {
        Activation {
            id: id.into(),
            kind: "test".into(),
            target: None,
            action: ActivationAction::Default,
        }
    }

    #[test]
    fn an_activation_before_a_handler_is_held_for_taking() {
        let mut state = Activations::default();
        assert!(state.route(click("launch")).is_none());
        assert_eq!(state.take_held(), Some(click("launch")));
        assert_eq!(state.take_held(), None);
    }

    #[test]
    fn with_a_handler_activations_go_to_it() {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        let mut state = Activations::default();
        state.set_handler(Arc::new(move |activation: Activation| {
            sink.lock().unwrap().push(activation.id)
        }));
        let (handler, activation) = state.route(click("a")).expect("routed");
        handler(activation);
        assert_eq!(state.take_held(), None);
        assert_eq!(*seen.lock().unwrap(), vec!["a".to_string()]);
    }
}
