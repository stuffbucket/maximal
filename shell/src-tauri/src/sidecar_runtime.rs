//! Sidecar-facing runtime for the Tauri shell.
//!
//! This module owns profile and endpoint policy, sidecar process generations,
//! readiness/protocol handling, sidecar-managed state, and presentation-neutral
//! HTTP transport. Native tray, window, splash, notification, and updater
//! presentation remains composed by `lib.rs`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    ipc::{CapabilityBuilder, Channel},
    AppHandle, Manager, State,
};
use tauri_plugin_shell::process::{Command, CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

#[cfg(target_os = "windows")]
use crate::windows_job::KillOnCloseJob;

const PRODUCTION_IDENTIFIER: &str = "co.stuffbucket.maximal";
const PRODUCTION_PORT: u16 = 4141;
pub(super) const LOOPBACK_HOST: &str = "127.0.0.1";

/// The environment every sidecar invocation shares: bind to loopback and use
/// the shell's resolved app folder.
pub(super) fn sidecar_env(data_dir: &Path) -> [(&'static str, &std::ffi::OsStr); 2] {
    [
        ("MAXIMAL_HOST", std::ffi::OsStr::new(LOOPBACK_HOST)),
        ("MAXIMAL_CONFIG_DIR", data_dir.as_os_str()),
    ]
}
const READY_MARKER: &str = "@@MAXIMAL_READY@@";
/// Prefix relayed to the splash by the parent presentation coordinator.
/// MUST match `BOOT_STATUS_MARKER` in `src/start.ts`.
const BOOT_STATUS_MARKER: &str = "@@MAXIMAL_STATUS@@";
const SIDECAR_READY_TIMEOUT: Duration = Duration::from_secs(30);
const SIDECAR_STOP_TIMEOUT: Duration = Duration::from_secs(10);
const DASHBOARD_RETRY_INTERVAL: Duration = Duration::from_secs(5);
const DASHBOARD_PERIODS: &[&str] = &["day", "week", "month"];
const MAX_STDOUT_LINE_BYTES: usize = 64 * 1024;
const PREFERRED_PORT_FILE: &str = "sidecar-port";
pub(super) const UPDATE_PAGE_URL: &str = "https://mxml.sh/";
pub(super) const SETTINGS_WINDOW_LABEL: &str = "settings";
pub(super) const DASHBOARD_WINDOW_LABEL: &str = "dashboard";

#[derive(Debug)]
pub(super) enum RuntimeEvent {
    State(SidecarState),
    Ready(SidecarEndpoint),
    BootStatus(String),
    Exit(i32),
    /// A sidecar restarted after a crash came back, and the crashes are
    /// frequent enough to say so (`CrashHistory::recovered`).
    RecoveredFromCrash,
    /// Maximal stopped and couldn't point Claude Code away from it
    /// (`maximal app claude-code --disable` failed).
    ClaudeCodeRevertFailed,
}

/// How long the shell waits before each automatic restart after the
/// sidecar stops unexpectedly: the first crash in `CRASH_WINDOW` restarts at
/// once, later ones back off. One more crash inside the window gives up.
pub(super) const CRASH_RESTART_DELAYS: [Duration; 4] = [
    Duration::ZERO,
    Duration::from_secs(2),
    Duration::from_secs(5),
    Duration::from_secs(15),
];
/// The span in which crashes count toward the restart limit.
pub(super) const CRASH_WINDOW: Duration = Duration::from_secs(120);
/// An error line counts as a crash's reason only if the crashed process
/// printed it this shortly before it exited.
const CRASH_REASON_WINDOW: Duration = Duration::from_secs(15);

/// What to do about one unexpected exit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum CrashDecision {
    /// Start a replacement after `delay`; `attempt` counts from 1.
    Restart { attempt: usize, delay: Duration },
    /// Too many crashes in `CRASH_WINDOW`: stay stopped until the person
    /// retries.
    GiveUp,
}

/// Recent unexpected exits, for the restart backoff and the crash-loop cap.
#[derive(Debug, Default)]
pub(super) struct CrashHistory {
    crashes: std::collections::VecDeque<std::time::Instant>,
    announced_at: Option<std::time::Instant>,
    gave_up: bool,
    /// The running state the sidecar had when it crashed, until a restart
    /// reports a running state again (`resumes`).
    crashed_in: Option<SidecarState>,
}

impl CrashHistory {
    fn prune(&mut self, now: std::time::Instant) {
        while self
            .crashes
            .front()
            .is_some_and(|at| now.saturating_duration_since(*at) >= CRASH_WINDOW)
        {
            self.crashes.pop_front();
        }
    }

    /// Count a crash at `now` and say whether to restart, and when.
    pub(super) fn record_crash(&mut self, now: std::time::Instant) -> CrashDecision {
        self.prune(now);
        self.crashes.push_back(now);
        match CRASH_RESTART_DELAYS.get(self.crashes.len() - 1) {
            Some(&delay) => CrashDecision::Restart {
                attempt: self.crashes.len(),
                delay,
            },
            None => {
                self.gave_up = true;
                CrashDecision::GiveUp
            }
        }
    }

    /// A restarted sidecar is ready. True when it's worth telling the
    /// person: a single crash that recovered at once isn't, a second crash
    /// inside `CRASH_WINDOW` is, at most once per window.
    pub(super) fn recovered(&mut self, now: std::time::Instant) -> bool {
        self.prune(now);
        let announce = self.crashes.len() >= 2
            && self
                .announced_at
                .is_none_or(|at| now.saturating_duration_since(at) >= CRASH_WINDOW);
        if announce {
            self.announced_at = Some(now);
        }
        announce
    }

    /// A restart couldn't come up (it didn't get ready, or couldn't spawn).
    pub(super) fn give_up(&mut self) {
        self.gave_up = true;
    }

    /// Remember the state a crash interrupted, if it was a running one.
    pub(super) fn crashed_while(&mut self, state: SidecarState) {
        if matches!(
            state,
            SidecarState::RunningAuthenticated | SidecarState::RunningUnauthenticated
        ) {
            self.crashed_in = Some(state);
        }
    }

    /// The shell reaches a running state: true when it is the one a crash
    /// interrupted, so the restart only resumes it and announcements for
    /// entering it (the sign-in nudge) aren't repeated. Any running state
    /// ends the recovery.
    pub(super) fn resumes(&mut self, state: SidecarState) -> bool {
        if !matches!(
            state,
            SidecarState::RunningAuthenticated | SidecarState::RunningUnauthenticated
        ) {
            return false;
        }
        self.crashed_in.take() == Some(state)
    }

    /// Whether the sidecar is stopped because it kept stopping after it
    /// had been running (rather than because it never started).
    pub(super) fn gave_up(&self) -> bool {
        self.gave_up
    }
}

/// The shell's `CrashHistory`, shared by the exit handler, the restart
/// timer and the presentation that words the Failed notification.
pub(super) struct CrashSupervisor(Mutex<CrashHistory>);

impl CrashSupervisor {
    pub(super) fn new() -> Self {
        Self(Mutex::new(CrashHistory::default()))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, CrashHistory> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(super) fn gave_up(&self) -> bool {
        self.lock().gave_up()
    }

    /// `CrashHistory::resumes`.
    pub(super) fn resumes(&self, state: SidecarState) -> bool {
        self.lock().resumes(state)
    }

    fn reset(&self) {
        *self.lock() = CrashHistory::default();
    }
}

/// The facts about one sidecar exit that decide what happens next.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct ExitFacts {
    /// An update or Windows Quit stopped it and waits for the exit.
    pub(super) handed_off: bool,
    /// The shell stopped it because its start already failed.
    pub(super) failure_stop: bool,
    /// `respawn_sidecar` stopped it to start a replacement.
    pub(super) restarting: bool,
    /// The shell itself is quitting.
    pub(super) exiting: bool,
    /// Exit code 0.
    pub(super) clean: bool,
    /// It had printed a valid ready line (it was running).
    pub(super) was_ready: bool,
    /// It was itself an automatic restart after a crash.
    pub(super) recovery: bool,
    pub(super) profile: AppProfile,
}

/// What a sidecar exit means.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ExitKind {
    /// Its owner (an update, Windows Quit) handles it.
    HandedOff,
    /// Stays Failed: the shell stopped a start that had already failed.
    FailureStop,
    /// A deliberate restart: start the replacement.
    Replace,
    /// A clean exit: the whole app shuts down.
    Shutdown,
    /// Killed while the shell quits: nothing more to do.
    Quitting,
    /// Never got running (or a development shell): the startup-failure path.
    StartFailed,
    /// Stopped unexpectedly after it was running, or while coming back from
    /// that: restart it (`CrashHistory`).
    Crashed,
}

pub(super) fn classify_exit(facts: ExitFacts) -> ExitKind {
    if facts.handed_off {
        ExitKind::HandedOff
    } else if facts.failure_stop {
        ExitKind::FailureStop
    } else if facts.restarting {
        ExitKind::Replace
    } else if facts.clean {
        ExitKind::Shutdown
    } else if facts.exiting {
        ExitKind::Quitting
    } else if facts.profile != AppProfile::Development && (facts.was_ready || facts.recovery) {
        // Development shells exit after a crash instead, so `app:dev` can
        // replace them.
        ExitKind::Crashed
    } else {
        ExitKind::StartFailed
    }
}

/// The exit status as a failure reason, for when the process said nothing.
pub(super) fn describe_exit(code: Option<i32>, signal: Option<i32>) -> String {
    match (code, signal) {
        (_, Some(signal)) => format!("The proxy was stopped by signal {signal}"),
        (Some(code), None) => format!("The proxy exited with code {code}"),
        (None, None) => "The proxy exited".to_string(),
    }
}

pub(super) struct RuntimeEvents(tokio::sync::mpsc::UnboundedSender<RuntimeEvent>);

pub(super) fn runtime_event_channel() -> (
    RuntimeEvents,
    tokio::sync::mpsc::UnboundedReceiver<RuntimeEvent>,
) {
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    (RuntimeEvents(tx), rx)
}

fn send_event(app: &AppHandle, event: RuntimeEvent) {
    if app.state::<RuntimeEvents>().0.send(event).is_err() {
        eprintln!("[shell] runtime event coordinator stopped");
    }
}

/// Runtime behavior is derived from the final Tauri identifier, including any
/// `tauri dev --config` override. Only the exact release identifier is allowed
/// to use production data or register updater surfaces; unknown identifiers
/// fail closed into a development profile.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum AppProfile {
    Production,
    Development,
    Test,
}

impl AppProfile {
    pub(super) fn from_identifier(identifier: &str) -> Self {
        if identifier == PRODUCTION_IDENTIFIER {
            Self::Production
        } else if identifier == format!("{PRODUCTION_IDENTIFIER}.test")
            || identifier.starts_with(&format!("{PRODUCTION_IDENTIFIER}.test."))
        {
            Self::Test
        } else {
            Self::Development
        }
    }

    fn as_env(self) -> &'static str {
        match self {
            Self::Production => "production",
            Self::Development => "development",
            Self::Test => "test",
        }
    }

    fn initial_port(self) -> u16 {
        match self {
            Self::Production => PRODUCTION_PORT,
            Self::Development | Self::Test => 0,
        }
    }

    pub(super) fn updates_enabled(self) -> bool {
        self == Self::Production
    }
}

pub(super) struct AppDataDir(pub(super) PathBuf);

/// The profile's app-data root. Setup resolves it and manages `AppDataDir`
/// before anything spawns, so `None` means setup never got that far; callers
/// treat it as a failure instead of panicking.
pub(super) fn app_data_dir(app: &AppHandle) -> Option<PathBuf> {
    app.try_state::<AppDataDir>().map(|dir| dir.0.clone())
}

pub(super) struct RuntimeExiting(std::sync::atomic::AtomicBool);

impl RuntimeExiting {
    pub(super) fn new() -> Self {
        Self(std::sync::atomic::AtomicBool::new(false))
    }

    fn begin(&self) -> bool {
        !self.0.swap(true, std::sync::atomic::Ordering::SeqCst)
    }

    fn get(&self) -> bool {
        self.0.load(std::sync::atomic::Ordering::SeqCst)
    }
}

pub(super) fn begin_exit(app: &AppHandle) -> bool {
    app.state::<RuntimeExiting>().begin()
}

fn preferred_port_file(data_dir: &Path) -> PathBuf {
    data_dir.join(PREFERRED_PORT_FILE)
}

pub(super) fn read_preferred_port(data_dir: &Path) -> Option<u16> {
    let raw = std::fs::read_to_string(preferred_port_file(data_dir)).ok()?;
    raw.trim().parse::<u16>().ok().filter(|port| *port > 0)
}

fn write_preferred_port(data_dir: &Path, port: u16) -> std::io::Result<()> {
    std::fs::create_dir_all(data_dir)?;
    std::fs::write(preferred_port_file(data_dir), format!("{port}\n"))
}

fn absolute_env_path(value: std::ffi::OsString) -> tauri::Result<PathBuf> {
    let path = PathBuf::from(value);
    if path.is_absolute() {
        Ok(path)
    } else {
        Ok(std::env::current_dir()?.join(path))
    }
}

fn production_data_dir() -> tauri::Result<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Some(app_data) = std::env::var_os("APPDATA") {
            return Ok(PathBuf::from(app_data).join("maximal"));
        }
        let home = std::env::var_os("USERPROFILE").ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "USERPROFILE is unavailable")
        })?;
        Ok(PathBuf::from(home)
            .join("AppData")
            .join("Roaming")
            .join("maximal"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = std::env::var_os("HOME").ok_or_else(|| {
            std::io::Error::new(std::io::ErrorKind::NotFound, "HOME is unavailable")
        })?;
        Ok(PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("maximal"))
    }
}

/// An explicit app folder: `MAXIMAL_CONFIG_DIR`, else the deprecated
/// `COPILOT_API_HOME` (with a warning). An empty value counts as unset.
fn config_dir_from_env(
    var: impl Fn(&str) -> Option<std::ffi::OsString>,
) -> Option<std::ffi::OsString> {
    let set = |name: &str| var(name).filter(|value| !value.is_empty());
    set("MAXIMAL_CONFIG_DIR").or_else(|| {
        let legacy = set("COPILOT_API_HOME")?;
        eprintln!("[shell] COPILOT_API_HOME is deprecated; set MAXIMAL_CONFIG_DIR instead");
        Some(legacy)
    })
}

pub(super) fn profile_data_override(profile: AppProfile) -> tauri::Result<Option<PathBuf>> {
    if let Some(home) = config_dir_from_env(|name| std::env::var_os(name)) {
        return absolute_env_path(home).map(Some);
    }
    match profile {
        AppProfile::Production => production_data_dir().map(Some),
        AppProfile::Development | AppProfile::Test => Ok(None),
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SidecarState {
    Starting,
    RunningUnauthenticated,
    RunningAuthenticated,
    #[allow(dead_code)]
    Stopped,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct SidecarEndpoint {
    generation: u64,
    port: u16,
}

impl SidecarEndpoint {
    pub(super) fn http_url(self, path: &str) -> String {
        format!("http://{LOOPBACK_HOST}:{}{path}", self.port)
    }

    pub(super) fn browser_origin(self) -> String {
        // Preserve the production origin used by every prior release. Besides
        // retaining localStorage, macOS's bundle exception is for localhost.
        format!("http://localhost:{}", self.port)
    }
}

#[derive(Debug)]
struct EndpointState {
    generation: u64,
    selected_port: Option<u16>,
    current: Option<SidecarEndpoint>,
    pending: bool,
    capability_ports: HashSet<u16>,
}

/// Generation-aware endpoint selected by the sidecar's authenticated ready
/// line. `selected_port` survives a sidecar restart because Tauri capabilities
/// can be added but not removed; every generation after the first therefore
/// asks for the same port.
pub(super) struct ManagedEndpoint(Mutex<EndpointState>);

impl ManagedEndpoint {
    pub(super) fn new() -> Self {
        Self(Mutex::new(EndpointState {
            generation: 0,
            selected_port: None,
            current: None,
            pending: false,
            capability_ports: HashSet::new(),
        }))
    }

    /// Every endpoint operation is a short field update that leaves the state
    /// consistent even if a holder panicked, so a poisoned lock is recovered
    /// instead of turning one panic into a panic on every later `current()`.
    fn lock(&self) -> std::sync::MutexGuard<'_, EndpointState> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(super) fn set_preferred_port(&self, port: Option<u16>) {
        let mut state = self.lock();
        if state.generation == 0 {
            state.selected_port = port;
        }
    }

    fn begin_generation(&self, profile: AppProfile, recovery: bool) -> SpawnGeneration {
        // Generate before locking: nothing that can panic runs under the lock.
        let nonce = generate_nonce();
        let mut state = self.lock();
        state.generation = state.generation.wrapping_add(1);
        state.current = None;
        state.pending = true;
        SpawnGeneration {
            generation: state.generation,
            requested_port: state
                .selected_port
                .unwrap_or_else(|| profile.initial_port()),
            nonce,
            recovery,
        }
    }

    pub(super) fn current(&self) -> Option<SidecarEndpoint> {
        self.lock().current
    }

    /// Whether `generation` is the newest one and has an endpoint.
    fn is_active(&self, generation: u64) -> bool {
        self.lock()
            .current
            .is_some_and(|endpoint| endpoint.generation == generation)
    }

    /// Whether no generation has started since `generation`.
    fn is_latest(&self, generation: u64) -> bool {
        self.lock().generation == generation
    }

    fn is_pending(&self, generation: u64) -> bool {
        let state = self.lock();
        state.generation == generation && state.pending
    }

    fn expire_pending(&self, generation: u64) -> bool {
        let mut state = self.lock();
        if state.generation != generation || !state.pending {
            return false;
        }
        state.generation = state.generation.wrapping_add(1);
        state.pending = false;
        true
    }

    fn clear_generation(&self, generation: u64) {
        let mut state = self.lock();
        if state.generation == generation {
            state.current = None;
            state.pending = false;
        }
    }

    /// Forget a persisted preferred port after its first launch failed. This is
    /// allowed only before any remote capability exists; after that, changing
    /// ports would leave a capability behind that Tauri cannot revoke.
    fn prepare_dynamic_retry(&self, generation: u64, requested_port: u16) -> bool {
        let mut state = self.lock();
        if state.generation != generation
            || state.current.is_some()
            || requested_port == 0
            || !state.capability_ports.is_empty()
            || state.selected_port != Some(requested_port)
        {
            return false;
        }
        state.selected_port = None;
        true
    }

    fn has_capability(&self, port: u16) -> bool {
        self.lock().capability_ports.contains(&port)
    }

    fn mark_capability(&self, port: u16) {
        self.lock().capability_ports.insert(port);
    }

    fn activate(&self, generation: u64, port: u16) -> bool {
        let mut state = self.lock();
        if state.generation != generation || !state.pending {
            return false;
        }
        state.selected_port = Some(port);
        state.current = Some(SidecarEndpoint { generation, port });
        state.pending = false;
        true
    }
}

#[derive(Clone, Debug)]
struct SpawnGeneration {
    generation: u64,
    requested_port: u16,
    nonce: String,
    /// Started automatically after the previous generation crashed.
    recovery: bool,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
struct SidecarReady {
    protocol: u8,
    host: String,
    port: u16,
    #[serde(rename = "instanceId")]
    instance_id: String,
    nonce: String,
}

fn validate_ready(
    ready: &SidecarReady,
    spawn: &SpawnGeneration,
    identifier: &str,
) -> Result<(), String> {
    if ready.protocol != 1 {
        return Err(format!("unsupported ready protocol {}", ready.protocol));
    }
    if ready.nonce != spawn.nonce {
        return Err("ready nonce did not match this sidecar generation".to_string());
    }
    if ready.instance_id != identifier {
        return Err("ready identifier did not match this Tauri instance".to_string());
    }
    if ready.host != LOOPBACK_HOST {
        return Err(format!("ready host must be {LOOPBACK_HOST}"));
    }
    if ready.port == 0 {
        return Err("ready port must be non-zero".to_string());
    }
    if spawn.requested_port != 0 && ready.port != spawn.requested_port {
        return Err(format!(
            "ready port {} did not match requested port {}",
            ready.port, spawn.requested_port
        ));
    }
    Ok(())
}

#[derive(Default)]
struct StdoutLines {
    pending: Vec<u8>,
}

impl StdoutLines {
    fn push(&mut self, chunk: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(chunk);
        let mut lines = Vec::new();
        while let Some(newline) = self.pending.iter().position(|byte| *byte == b'\n') {
            let mut raw = self.pending.drain(..=newline).collect::<Vec<_>>();
            raw.pop();
            if raw.last() == Some(&b'\r') {
                raw.pop();
            }
            lines.push(String::from_utf8_lossy(&raw).into_owned());
        }
        if self.pending.len() > MAX_STDOUT_LINE_BYTES {
            let raw = std::mem::take(&mut self.pending);
            lines.push(String::from_utf8_lossy(&raw).into_owned());
        }
        lines
    }
}

/// A child whose whole process tree `kill()` ends. On Windows the tree also
/// ends when this is dropped or the shell exits, however it exits.
struct ContainedChild {
    child: CommandChild,
    #[cfg(target_os = "windows")]
    _job: KillOnCloseJob,
}

impl ContainedChild {
    fn spawn(
        command: Command,
    ) -> tauri::Result<(tauri::async_runtime::Receiver<CommandEvent>, Self)> {
        // A POSIX process group, or a Job Object that only `kill()` ends.
        let command = command.set_process_group(true);
        #[cfg(target_os = "windows")]
        let command = command.env("MAXIMAL_SIDECAR_AWAIT_CONTAINMENT", "1");
        #[cfg_attr(not(target_os = "windows"), allow(unused_mut))]
        let (events, mut child) = command
            .spawn()
            .map_err(|e| tauri::Error::Anyhow(e.into()))?;

        // The sidecar starts no process until it reads a byte from stdin
        // (src/lib/start/containment.ts), so nothing it starts escapes the job.
        #[cfg(target_os = "windows")]
        let _job = match KillOnCloseJob::assign(child.pid())
            .map_err(|e| tauri::Error::Anyhow(e.into()))
            .and_then(|job| match child.write(b"\n") {
                Ok(()) => Ok(job),
                Err(e) => Err(tauri::Error::Anyhow(e.into())),
            }) {
            Ok(job) => job,
            Err(err) => {
                let _ = child.kill();
                return Err(err);
            }
        };

        Ok((
            events,
            Self {
                child,
                #[cfg(target_os = "windows")]
                _job,
            },
        ))
    }

    fn pid(&self) -> u32 {
        self.child.pid()
    }

    fn kill(self) {
        let _ = self.child.kill();
    }
}

/// Owns the sidecar process for the lifetime of the app.
///
/// Wrapped in `Mutex<Option<...>>` because Tauri's managed-state
/// API requires `Send + Sync`, and the child handle is consumed
/// (option becomes None) once `kill()` is issued so subsequent
/// kill calls become harmless no-ops.
struct RunningSidecar {
    generation: u64,
    child: ContainedChild,
}

pub(super) struct Sidecar(Mutex<Option<RunningSidecar>>);

impl Sidecar {
    pub(super) fn new() -> Self {
        Self(Mutex::new(None))
    }

    fn set(&self, generation: u64, child: ContainedChild) {
        *self.0.lock().expect("sidecar mutex poisoned") =
            Some(RunningSidecar { generation, child });
    }

    fn generation(&self) -> Option<u64> {
        self.0
            .lock()
            .expect("sidecar mutex poisoned")
            .as_ref()
            .map(|sidecar| sidecar.generation)
    }

    fn clear_generation(&self, generation: u64) {
        let mut current = self.0.lock().expect("sidecar mutex poisoned");
        if current
            .as_ref()
            .is_some_and(|sidecar| sidecar.generation == generation)
        {
            current.take();
        }
    }

    fn take(&self) -> Option<ContainedChild> {
        self.0
            .lock()
            .expect("sidecar mutex poisoned")
            .take()
            .map(|sidecar| sidecar.child)
    }
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        // Last-resort cleanup if RunEvent::ExitRequested didn't fire
        // (e.g. a Rust panic inside `app.run`, or some other abnormal
        // teardown). We skip the SIGTERM-then-SIGKILL escalation that
        // `kill_sidecar` does — Drop is the abnormal-exit path, where
        // graceful shutdown isn't on the table anyway. CommandChild::kill()
        // is SIGKILL under the hood, which is exactly what we want here:
        // don't leak a zombie.
        if let Ok(mut guard) = self.0.lock() {
            if let Some(sidecar) = guard.take() {
                sidecar.child.kill();
            }
        }
    }
}

/// Snapshot of the last non-fatal upstream rejection (quota exhausted,
/// model not on plan, transient upstream error). Pulled from the
/// sidecar's `/settings/api/auth/github/status` endpoint and used to
/// drive the ATTENTION tray icon and tooltip. The sidecar raises the
/// notification for it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RejectionSnapshot {
    pub(super) message: String,
    status: u16,
    at: String,
    remediation_url: Option<String>,
}

/// Tracks the most recent rejection snapshot the rejection poller has
/// observed. None = no recent non-fatal rejection (healthy). Wrapped
/// in Mutex because both the polling task and tray-refresh path read it.
pub(super) struct LastRejection(Mutex<Option<RejectionSnapshot>>);

impl LastRejection {
    pub(super) fn new() -> Self {
        Self(Mutex::new(None))
    }

    pub(super) fn get(&self) -> Option<RejectionSnapshot> {
        self.0.lock().expect("rejection mutex poisoned").clone()
    }

    /// Stores `next`; true when it differs from what was stored, so the
    /// tray needs refreshing.
    pub(super) fn set(&self, next: Option<RejectionSnapshot>) -> bool {
        let mut guard = self.0.lock().expect("rejection mutex poisoned");
        if *guard == next {
            return false;
        }
        *guard = next;
        true
    }
}

/// The latest available release, as last reported by the sidecar's
/// `/settings/api/update-status`. None = up to date (or unknown). Drives the
/// "Update to X.Y.Z…" tray item and a one-shot OS notification when a newer
/// version first appears. Mutex because the poll task writes it while the
/// tray-refresh and menu-event paths read it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct UpdateSnapshot {
    /// Latest version, no leading "v".
    pub(super) latest: String,
    /// Install-channel-neutral download page, or the Linux guide's update
    /// section for an apt install.
    pub(super) url: String,
    /// For an apt install (the Debian/Ubuntu packages), the command that
    /// upgrades it. Maximal never runs it: the tray item opens Settings, which
    /// shows it to copy.
    pub(super) apt_command: Option<String>,
}

/// Tracks the most recent update snapshot the poll loop has observed. Wrapped
/// in Mutex because the polling task and the tray paths both touch it.
pub(super) struct LatestUpdate(Mutex<Option<UpdateSnapshot>>);

impl LatestUpdate {
    pub(super) fn new() -> Self {
        Self(Mutex::new(None))
    }

    pub(super) fn get(&self) -> Option<UpdateSnapshot> {
        self.0.lock().expect("update mutex poisoned").clone()
    }

    /// Stores the snapshot; returns true if it changed (a newly available
    /// version, a changed target, or clearing back to up-to-date). Callers
    /// fire the one-shot notification only when the new value is Some, so a
    /// repeated periodic check that finds the same version doesn't re-nag.
    pub(super) fn set(&self, next: Option<UpdateSnapshot>) -> bool {
        let mut guard = self.0.lock().expect("update mutex poisoned");
        if *guard == next {
            return false;
        }
        *guard = next;
        true
    }
}

/// One thing a plugin asks the person to do now (`status.attention` in the
/// plugin SDK), as a tray menu entry: the plugin, and one of its actions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct AttentionEntry {
    /// Plugin id, as the actions route takes it.
    pub(super) plugin: String,
    /// Plugin display name, for the menu label.
    pub(super) plugin_name: String,
    /// Action id, stable for the same thing across polls.
    pub(super) action: String,
    /// The plugin's own English label for the action.
    pub(super) label: String,
}

impl AttentionEntry {
    /// The tray item's text: `FigJam: Approve "name"`.
    pub(super) fn menu_text(&self) -> String {
        format!("{}: {}", self.plugin_name, self.label)
    }

    /// The tray item's id; `parse_attention_menu_id` reads it back.
    pub(super) fn menu_id(&self) -> String {
        format!("{ATTENTION_MENU_PREFIX}{}:{}", self.plugin, self.action)
    }
}

const ATTENTION_MENU_PREFIX: &str = "plugin-action:";

/// Ids go into a URL path and a menu id, so only the characters plugin and
/// action ids are made of are let through.
fn is_path_safe_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

/// The plugin and action a tray item id (`AttentionEntry::menu_id`) names.
pub(super) fn parse_attention_menu_id(id: &str) -> Option<(&str, &str)> {
    let (plugin, action) = id.strip_prefix(ATTENTION_MENU_PREFIX)?.split_once(':')?;
    (is_path_safe_id(plugin) && is_path_safe_id(action)).then_some((plugin, action))
}

/// What `GET /settings/api/plugins/attention` says, one entry per action.
/// Anything malformed is skipped rather than failing the whole poll.
pub(super) fn parse_attention(payload: &serde_json::Value) -> Vec<AttentionEntry> {
    let Some(items) = payload
        .get("attention")
        .and_then(serde_json::Value::as_array)
    else {
        return Vec::new();
    };
    let text = |value: &serde_json::Value, key: &str| {
        value
            .get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let mut entries = Vec::new();
    for item in items {
        let (Some(plugin), Some(plugin_name)) = (text(item, "plugin"), text(item, "name")) else {
            continue;
        };
        let Some(actions) = item.get("actions").and_then(serde_json::Value::as_array) else {
            continue;
        };
        for action in actions {
            let (Some(id), Some(label)) = (text(action, "id"), text(action, "label")) else {
                continue;
            };
            let entry = AttentionEntry {
                plugin: plugin.clone(),
                plugin_name: plugin_name.clone(),
                action: id,
                label,
            };
            if parse_attention_menu_id(&entry.menu_id()).is_some() {
                entries.push(entry);
            }
        }
    }
    entries
}

/// What plugins currently ask for, as the poll loop last saw it. Non-empty
/// turns the tray icon to ATTENTION and adds the actions to the menu. Mutex
/// because the poll task writes it while the tray paths read it.
pub(super) struct PluginAttention(Mutex<Vec<AttentionEntry>>);

impl PluginAttention {
    pub(super) fn new() -> Self {
        Self(Mutex::new(Vec::new()))
    }

    pub(super) fn get(&self) -> Vec<AttentionEntry> {
        self.0.lock().expect("attention mutex poisoned").clone()
    }

    /// Stores the entries; returns true if they changed.
    pub(super) fn set(&self, next: Vec<AttentionEntry>) -> bool {
        let mut guard = self.0.lock().expect("attention mutex poisoned");
        if *guard == next {
            return false;
        }
        *guard = next;
        true
    }
}

/// One-shot fetch of `/settings/api/plugins/attention`. None when the sidecar
/// couldn't be asked (silent skip, like the other polls: don't churn the tray
/// on a transient); Some(empty) when nothing needs the person.
pub(super) async fn fetch_plugin_attention(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
) -> Option<Vec<AttentionEntry>> {
    let key = app.state::<ShellApiKey>().value().to_owned();
    let resp = client.get(url).header("x-api-key", key).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let payload: serde_json::Value = resp.json().await.ok()?;
    Some(parse_attention(&payload))
}

/// Armed by an in-place update just before it stops the sidecar. The
/// Terminated handler hands the exit to the waiting update instead of
/// quitting the app (a clean exit) or marking it Failed (a hard kill): the
/// installer is about to replace the sidecar's executable and relaunch.
pub(super) struct SidecarHandoff(Mutex<Option<tokio::sync::oneshot::Sender<()>>>);

impl SidecarHandoff {
    pub(super) fn new() -> Self {
        Self(Mutex::new(None))
    }

    fn arm(&self, tx: tokio::sync::oneshot::Sender<()>) {
        *self.0.lock().expect("handoff mutex poisoned") = Some(tx);
    }

    /// The waiting update's sender, if one is armed. Clears it.
    fn take(&self) -> Option<tokio::sync::oneshot::Sender<()>> {
        self.0.lock().expect("handoff mutex poisoned").take()
    }
}

/// Holds the most recent failure reason, so a transition to Failed can tell
/// the user *why* (on the splash and in the OS notification) instead of a
/// generic "couldn't start". A reason is current only for the attempt that
/// produced it: it is cleared when a retry begins and when a generation gets
/// ready, and a crash replaces it with what that process printed just before
/// it exited, or else its exit status (`reason_for_exit`).
pub(super) struct LastSidecarError(Mutex<Option<SidecarError>>);

#[derive(Clone, Debug, PartialEq, Eq)]
struct SidecarError {
    reason: String,
    /// The generation that printed it; 0 for a reason the shell found.
    generation: u64,
    at: std::time::Instant,
}

impl LastSidecarError {
    pub(super) fn new() -> Self {
        Self(Mutex::new(None))
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<SidecarError>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A reason the shell itself determined, current as of now.
    fn set(&self, reason: Option<String>) {
        *self.lock() = reason.map(|reason| SidecarError {
            reason,
            generation: 0,
            at: std::time::Instant::now(),
        });
    }

    /// An error line one generation printed.
    fn note(&self, generation: u64, reason: String) {
        *self.lock() = Some(SidecarError {
            reason,
            generation,
            at: std::time::Instant::now(),
        });
    }

    pub(super) fn get(&self) -> Option<String> {
        self.lock().as_ref().map(|error| error.reason.clone())
    }

    /// Replace the reason with this crash's own: the line `generation`
    /// printed within `CRASH_REASON_WINDOW` of `now`, else the exit status.
    fn settle_for_exit(
        &self,
        generation: u64,
        now: std::time::Instant,
        exit_status: String,
    ) -> String {
        let mut slot = self.lock();
        let reason = reason_for_exit(slot.as_ref(), generation, now).unwrap_or(exit_status);
        *slot = Some(SidecarError {
            reason: reason.clone(),
            generation: 0,
            at: now,
        });
        reason
    }
}

/// The remembered error line, if `generation` printed it shortly before `now`.
fn reason_for_exit(
    last: Option<&SidecarError>,
    generation: u64,
    now: std::time::Instant,
) -> Option<String> {
    last.filter(|error| {
        error.generation == generation
            && now.saturating_duration_since(error.at) <= CRASH_REASON_WINDOW
    })
    .map(|error| error.reason.clone())
}

/// Tracks the current SidecarState behind a Mutex so the polling task
/// (Tokio) and the menu-event callback (main thread) can both touch it.
pub(super) struct AppStatus(Mutex<SidecarState>);

impl AppStatus {
    pub(super) fn new() -> Self {
        Self(Mutex::new(SidecarState::Starting))
    }

    pub(super) fn get(&self) -> SidecarState {
        *self.0.lock().expect("status mutex poisoned")
    }

    /// Returns Some(previous) if the state changed, None otherwise.
    pub(super) fn set(&self, next: SidecarState) -> Option<SidecarState> {
        let mut guard = self.0.lock().expect("status mutex poisoned");
        if *guard == next {
            return None;
        }
        let prev = *guard;
        *guard = next;
        Some(prev)
    }
}
/// Set while `respawn_sidecar` is intentionally cycling the sidecar (the
/// account-switch / sign-in / sign-out reboot). The old sidecar exits cleanly
/// from our SIGTERM, which the Terminated handler would otherwise read as a
/// user-initiated quit and bring the WHOLE app down — stranding the tray and
/// killing the reboot before the replacement spawns. The handler consumes this
/// flag and keeps the app alive for the respawn instead.
pub(super) struct SidecarRestarting(Mutex<HashSet<u64>>);

impl SidecarRestarting {
    pub(super) fn new() -> Self {
        Self(Mutex::new(HashSet::new()))
    }

    /// Mark one exact generation's exit as an intentional restart. A newer
    /// generation can exit first without consuming the old one's handoff.
    fn begin(&self, generation: u64) {
        self.0
            .lock()
            .expect("restart mutex poisoned")
            .insert(generation);
    }

    fn consume(&self, generation: u64) -> bool {
        self.0
            .lock()
            .expect("restart mutex poisoned")
            .remove(&generation)
    }

    fn in_progress(&self) -> bool {
        !self.0.lock().expect("restart mutex poisoned").is_empty()
    }
}

/// Marks a child that the shell is stopping because startup already failed.
/// Its clean SIGTERM exit must leave the tray in Failed rather than exit the app.
pub(super) struct SidecarFailureStop(Mutex<HashSet<u64>>);

impl SidecarFailureStop {
    pub(super) fn new() -> Self {
        Self(Mutex::new(HashSet::new()))
    }

    fn begin(&self, generation: u64) {
        self.0
            .lock()
            .expect("failure-stop mutex poisoned")
            .insert(generation);
    }

    fn consume(&self, generation: u64) -> bool {
        self.0
            .lock()
            .expect("failure-stop mutex poisoned")
            .remove(&generation)
    }
}

/// Random per-launch key the shell shares with its sidecar so the
/// webview can authenticate against /settings/api/* even when the user
/// has enabled "Block unknown connections." Injected as an env var when
/// spawning the sidecar; surfaced to the webview through the
/// `get_shell_api_key` Tauri command.
///
/// Lifetime is the shell process — a relaunch picks a fresh value, no
/// disk persistence. The sidecar dies with us, so there's no orphan key
/// to clean up.
pub(super) struct ShellApiKey(String);

impl ShellApiKey {
    pub(super) fn new() -> Self {
        Self(generate_shell_api_key())
    }

    pub(super) fn value(&self) -> &str {
        &self.0
    }
}

/// 16 cryptographically-random bytes, hex-encoded, with a recognisable
/// prefix so it's greppable in logs / config diffs. Total length 41
/// chars — comfortably inside the sidecar's API_KEY_VALUE_PATTERN range
/// (8–128 chars of [A-Za-z0-9_-]).
///
/// Sourced via `getrandom`, which pulls bytes from the OS CSPRNG on every
/// target (`/dev/urandom` / `getrandom(2)` on Unix, `BCryptGenRandom` on
/// Windows). The previous implementation opened `/dev/urandom` directly,
/// which does not exist on Windows and would panic the shell at startup —
/// the single hardest Windows-parity blocker in this file.
fn random_hex() -> String {
    let mut buf = [0u8; 16];
    getrandom::fill(&mut buf).expect("could not read OS CSPRNG");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn generate_shell_api_key() -> String {
    format!("mxlshell_{}", random_hex())
}

fn generate_nonce() -> String {
    random_hex()
}
/// Streaming event the dashboard subscriber sends down the
/// `Channel<TokenUsageEvent>`. Tagged so the JS side can `switch` on
/// `msg.event` and unpack `msg.data` without sniffing shape.
///
/// `Update` carries the JSON response from `/token-usage?period=…`
/// verbatim. `Error` carries a stringified failure for the most
/// recent fetch attempt — the loop keeps retrying after emitting one
/// so a single blip doesn't kill the live feed.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "event", content = "data")]
pub(super) enum TokenUsageEvent {
    Update { payload: serde_json::Value },
    Error { message: String },
}

/// Sanitize the period string from the JS side, defaulting to "day"
/// for anything unrecognized. Returns `&'static str` so the URL
/// builder doesn't re-allocate per poll.
fn canonical_period(requested: &str) -> &'static str {
    DASHBOARD_PERIODS
        .iter()
        .copied()
        .find(|p| *p == requested)
        .unwrap_or("day")
}

/// Data-update interval after a successful fetch: 500 ms per digit of the
/// total tokens used (0–9 → 500 ms, 10–99 → 1 s, … 100K–999,999 → 3 s), and
/// a flat 10 s from a million on. The point is only to show tokens are
/// coming in, not to hammer the sidecar. Same rule as `pollIntervalMs` in
/// shell/src/dashboard/main.ts.
fn dashboard_poll_interval(payload: &serde_json::Value) -> Duration {
    let total = payload
        .pointer("/totals/total_tokens")
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    if total >= 1_000_000 {
        return Duration::from_secs(10);
    }
    let digits = total.checked_ilog10().map_or(1, |d| d + 1);
    Duration::from_millis(500 * u64::from(digits))
}

/// One-shot GET of `/token-usage?period=…` against the local sidecar.
/// Returns the parsed JSON body on 2xx, an error string otherwise.
async fn fetch_token_usage(
    client: &reqwest::Client,
    endpoint: SidecarEndpoint,
    period: &str,
) -> Result<serde_json::Value, String> {
    let url = endpoint.http_url(&format!("/token-usage?period={period}"));
    let response = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("status {}", response.status()));
    }
    response
        .json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())
}

/// Streaming command: subscribes the caller to a steady feed of
/// `/token-usage?period=…` snapshots. The loop terminates when the
/// JS side drops the channel (next `send` returns Err) — which is
/// also how period changes work: the webview discards the current
/// channel + calls `subscribe_token_usage` again with the new period.
///
/// Errors during a single fetch are emitted as `Error` events but do
/// not terminate the loop — transient sidecar restarts shouldn't
/// require the dashboard to re-subscribe.
pub(super) async fn subscribe_token_usage(
    endpoint: State<'_, ManagedEndpoint>,
    period: String,
    on_event: Channel<TokenUsageEvent>,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(|e| e.to_string())?;
    let period = canonical_period(&period);

    loop {
        let Some(current) = endpoint.current() else {
            if on_event
                .send(TokenUsageEvent::Error {
                    message: "sidecar is not ready".to_string(),
                })
                .is_err()
            {
                return Ok(());
            }
            tokio::time::sleep(DASHBOARD_RETRY_INTERVAL).await;
            continue;
        };
        let wait = match fetch_token_usage(&client, current, period).await {
            Ok(payload) => {
                let wait = dashboard_poll_interval(&payload);
                if on_event.send(TokenUsageEvent::Update { payload }).is_err() {
                    return Ok(());
                }
                wait
            }
            Err(message) => {
                if on_event.send(TokenUsageEvent::Error { message }).is_err() {
                    return Ok(());
                }
                DASHBOARD_RETRY_INTERVAL
            }
        };
        tokio::time::sleep(wait).await;
    }
}

pub(super) fn get_shell_api_key(state: State<'_, ShellApiKey>) -> String {
    state.value().to_string()
}
#[derive(Debug, Deserialize)]
pub(super) struct SetupCheckResult {
    pub(super) ok: bool,
}

#[derive(Debug, Deserialize)]
pub(super) struct SetupChecks {
    #[serde(rename = "githubAuth")]
    pub(super) github_auth: SetupCheckResult,
}

#[derive(Debug, Deserialize)]
pub(super) struct SetupStatusResponse {
    pub(super) checks: SetupChecks,
}
pub(super) fn spawn_sidecar(app: &AppHandle) -> tauri::Result<()> {
    spawn_generation(app, false)
}

/// Start one sidecar generation; `recovery` marks an automatic restart after
/// a crash. Every start, first or restart, goes through here, so containment,
/// the readiness nonce, the port and the capability are the same each time.
fn spawn_generation(app: &AppHandle, recovery: bool) -> tauri::Result<()> {
    // sidecar("maximal") resolves `maximal` next to this executable: the
    // arch-suffixed `bundle.externalBin` copy Tauri places there on macOS and
    // Windows, and the `maximal` package's /usr/bin/maximal for the Linux
    // maximal-desktop package (which bundles no sidecar).
    let profile = *app.state::<AppProfile>();
    let data_dir = app_data_dir(app).ok_or_else(|| {
        tauri::Error::Anyhow(std::io::Error::other("the app-data directory is not resolved").into())
    })?;
    let spawn = app
        .state::<ManagedEndpoint>()
        .begin_generation(profile, recovery);
    let port = spawn.requested_port.to_string();
    let identifier = app.config().identifier.clone();
    let args = if profile == AppProfile::Production {
        vec!["start", "--replace", "--port", port.as_str()]
    } else {
        // Profile identity and preferred-port fallback own dev/test handoff;
        // never evict a process merely because it answered on that port.
        vec!["start", "--port", port.as_str()]
    };
    let mut cmd = app
        .shell()
        .sidecar("maximal")
        .map_err(|e| tauri::Error::Anyhow(e.into()))?
        .args(args)
        .envs(sidecar_env(&data_dir))
        .env("MAXIMAL_APP_PROFILE", profile.as_env())
        .env("MAXIMAL_INSTANCE_ID", &identifier)
        .env("MAXIMAL_INSTANCE_NONCE", &spawn.nonce);
    if profile != AppProfile::Production {
        cmd = cmd.env("MAXIMAL_UPDATE_POLICY", "disabled");
    }

    // The settings + dashboard UIs are embedded directly in the sidecar
    // binary and served at /ui/* (see src/routes/ui/route.ts), so there is
    // nothing to stage or point at — the UI travels inside the binary in
    // both `tauri dev` and packaged builds. NODE_ENV=production is still
    // set for parity with `maximal start` defaults elsewhere.
    cmd = cmd.env("NODE_ENV", "production");
    // Hand the shell's PID to the sidecar for its parent-death watchdog. This
    // remains a cross-platform fallback; on Windows the kill-on-close Job Object
    // ends the process tree in the kernel when the shell handle closes.
    cmd = cmd.env("MAXIMAL_SIDECAR_PARENT_PID", std::process::id().to_string());
    // Shell-internal API key — the webview reads it via the
    // `get_shell_api_key` Tauri command and sends it on every
    // /settings/api/* request. Lets the user's own UI keep working
    // after they flip "Block unknown connections."
    cmd = cmd.env("MAXIMAL_SHELL_KEY", app.state::<ShellApiKey>().value());

    let (mut rx, child) = ContainedChild::spawn(cmd)?;

    app.state::<Sidecar>().set(spawn.generation, child);

    let handle = app.clone();
    let event_spawn = spawn.clone();
    tauri::async_runtime::spawn(async move {
        let mut stdout = StdoutLines::default();
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(chunk) => {
                    for line in stdout.push(&chunk) {
                        handle_sidecar_stdout(&handle, &event_spawn, &identifier, &line);
                    }
                }
                CommandEvent::Stderr(line) => {
                    let text = String::from_utf8_lossy(&line);
                    eprintln!("[maximal] {text}");
                    // Remember the latest error-looking line as the failure
                    // reason for the splash + notification. Best-effort heuristic
                    // over consola's output; falls back to a generic message.
                    if let Some(reason) = extract_error_reason(&text) {
                        handle
                            .state::<LastSidecarError>()
                            .note(event_spawn.generation, reason);
                    }
                }
                CommandEvent::Terminated(payload) => {
                    let was_ready = handle
                        .state::<ManagedEndpoint>()
                        .is_active(event_spawn.generation);
                    handle
                        .state::<Sidecar>()
                        .clear_generation(event_spawn.generation);
                    handle
                        .state::<ManagedEndpoint>()
                        .clear_generation(event_spawn.generation);
                    eprintln!("[maximal] sidecar exited: {:?}", payload);
                    handle_sidecar_exit(
                        &handle,
                        &event_spawn,
                        payload.code,
                        payload.signal,
                        was_ready,
                    );
                    break;
                }
                _ => {}
            }
        }
    });

    let timeout_handle = app.clone();
    let generation = spawn.generation;
    let recovery = spawn.recovery;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SIDECAR_READY_TIMEOUT).await;
        // Only a process that is still running without a ready line has
        // timed out; one that already exited was handled by its exit (a
        // crash restart may be waiting on this very generation).
        let still_running = timeout_handle.state::<Sidecar>().generation() == Some(generation);
        if still_running
            && timeout_handle
                .state::<ManagedEndpoint>()
                .expire_pending(generation)
        {
            let reason = format!(
                "sidecar did not emit a valid {READY_MARKER} line within {} seconds",
                SIDECAR_READY_TIMEOUT.as_secs()
            );
            eprintln!("[shell] {reason}");
            timeout_handle.state::<LastSidecarError>().set(Some(reason));
            if recovery {
                // A restart after a crash that never came up: stop retrying.
                timeout_handle.state::<CrashSupervisor>().lock().give_up();
            }
            timeout_handle
                .state::<SidecarFailureStop>()
                .begin(generation);
            kill_sidecar(&timeout_handle);
            send_event(&timeout_handle, RuntimeEvent::State(SidecarState::Failed));
        }
    });

    Ok(())
}

/// Decide what one sidecar exit means (`classify_exit`) and act on it.
fn handle_sidecar_exit(
    handle: &AppHandle,
    spawn: &SpawnGeneration,
    code: Option<i32>,
    signal: Option<i32>,
    was_ready: bool,
) {
    let profile = *handle.state::<AppProfile>();
    // An owning lifecycle (in-place update or Windows Quit) stopped it and is
    // waiting for proof that it is gone. Hand off the event and leave the
    // app-level decision to that caller.
    let handoff = handle.state::<SidecarHandoff>().take();
    let facts = ExitFacts {
        handed_off: handoff.is_some(),
        failure_stop: handle
            .state::<SidecarFailureStop>()
            .consume(spawn.generation),
        restarting: handle
            .state::<SidecarRestarting>()
            .consume(spawn.generation),
        exiting: handle.state::<RuntimeExiting>().get(),
        clean: code == Some(0),
        was_ready,
        recovery: spawn.recovery,
        profile,
    };
    match classify_exit(facts) {
        ExitKind::HandedOff => {
            if let Some(tx) = handoff {
                let _ = tx.send(());
            }
        }
        // A startup timeout or capability failure deliberately stopped this
        // generation. Its exit must keep the shell's Failed state instead of
        // quitting the app.
        ExitKind::FailureStop => {
            eprintln!("[maximal] (startup failure — keeping the app in Failed)");
        }
        // Intentional restart (account switch / sign-in / sign-out reboot)?
        // Start the replacement only after this termination event proves
        // the old listener released the persisted port.
        ExitKind::Replace => {
            eprintln!("[maximal] intentional restart — starting replacement");
            if let Err(err) = spawn_sidecar(handle) {
                report_respawn_spawn_failure(handle, &err);
            }
        }
        // A clean exit signals an intentional shutdown: either kill_sidecar's
        // SIGTERM (Quit) or an external caller hit /_internal/shutdown (a
        // fresh `bun run app:dev` evicting a previous session, the `maximal
        // start --replace` CLI flow). The user wants the WHOLE app to come
        // down, not a tray over a dead backend. handle.exit(0) is idempotent,
        // so overlapping with our own ExitRequested path is fine.
        ExitKind::Shutdown => send_event(handle, RuntimeEvent::Exit(0)),
        // Quit escalated to a hard kill. Nothing restarts; the revert below
        // still undoes a Claude Code base URL the sidecar couldn't.
        ExitKind::Quitting => reconcile_claude_code_revert(handle, RevertThen::Nothing),
        ExitKind::Crashed => {
            let now = std::time::Instant::now();
            let reason = handle.state::<LastSidecarError>().settle_for_exit(
                spawn.generation,
                now,
                describe_exit(code, signal),
            );
            let interrupted = handle.state::<AppStatus>().get();
            let supervisor = handle.state::<CrashSupervisor>();
            let mut history = supervisor.lock();
            history.crashed_while(interrupted);
            match history.record_crash(now) {
                CrashDecision::Restart { attempt, delay } => {
                    drop(history);
                    eprintln!(
                        "[shell] sidecar stopped unexpectedly ({reason}); restart {attempt} in {delay:?}"
                    );
                    // No Claude Code revert here: the replacement re-applies
                    // the routing it owns at boot, and a revert racing that
                    // boot could undo it while Maximal runs.
                    send_event(handle, RuntimeEvent::State(SidecarState::Starting));
                    schedule_crash_restart(handle, spawn.generation, delay);
                }
                CrashDecision::GiveUp => {
                    if !should_apply_give_up_effects(
                        &history,
                        &handle.state::<ManagedEndpoint>(),
                        spawn.generation,
                    ) {
                        eprintln!(
                            "[shell] stale crash give-up for generation {} ignored",
                            spawn.generation
                        );
                        return;
                    }
                    eprintln!("[shell] sidecar kept stopping ({reason}); not restarting it again");
                    reconcile_claude_code_revert(handle, RevertThen::Report);
                    send_event(handle, RuntimeEvent::State(SidecarState::Failed));
                }
            }
        }
        ExitKind::StartFailed => {
            if !was_ready
                && profile != AppProfile::Production
                && handle
                    .state::<ManagedEndpoint>()
                    .prepare_dynamic_retry(spawn.generation, spawn.requested_port)
            {
                eprintln!(
                    "[shell] preferred port {} failed before readiness; retrying with a kernel-selected port",
                    spawn.requested_port
                );
                if let Some(data_dir) = app_data_dir(handle) {
                    if let Err(err) = std::fs::remove_file(preferred_port_file(&data_dir)) {
                        if err.kind() != std::io::ErrorKind::NotFound {
                            eprintln!("[shell] could not clear failed preferred port: {err}");
                        }
                    }
                }
                send_event(handle, RuntimeEvent::State(SidecarState::Starting));
                if let Err(err) = spawn_sidecar(handle) {
                    eprintln!("[shell] dynamic-port retry failed: {err}");
                    send_event(handle, RuntimeEvent::State(SidecarState::Failed));
                }
                return;
            }
            // The sidecar never reached its graceful-shutdown reconciler, so a
            // Claude Code base URL it wrote may be stranded over a dead proxy.
            // We outlive it, so revert on its behalf via the shared CLI
            // subcommand: ownership-guarded and intent-neutral (it removes only
            // the base URL we wrote and keeps the routing intent, so a later
            // start re-applies it). Development shells then exit so the
            // external app:dev launcher can replace them without signaling a
            // stale recorded PID; production and test builds keep the tray in
            // Failed so the user can inspect logs and retry.
            if profile == AppProfile::Development {
                reconcile_claude_code_revert(handle, RevertThen::Exit);
            } else {
                handle.state::<LastSidecarError>().settle_for_exit(
                    spawn.generation,
                    std::time::Instant::now(),
                    describe_exit(code, signal),
                );
                reconcile_claude_code_revert(handle, RevertThen::Report);
                send_event(handle, RuntimeEvent::State(SidecarState::Failed));
            }
        }
    }
}

/// Start a replacement for `crashed` after `delay`, unless something else
/// has started a sidecar since (Retry, a deliberate restart) or the shell is
/// quitting. The replacement goes through `spawn_generation` like every
/// start, on the same selected port.
fn respawn_spawn_failure_reason(err: &tauri::Error) -> String {
    format!("could not restart the proxy: {err}")
}

fn record_respawn_spawn_failure(last_error: &LastSidecarError, err: &tauri::Error) -> String {
    let reason = respawn_spawn_failure_reason(err);
    last_error.set(Some(reason.clone()));
    reason
}

fn report_respawn_spawn_failure(app: &AppHandle, err: &tauri::Error) {
    let reason = record_respawn_spawn_failure(&app.state::<LastSidecarError>(), err);
    eprintln!("[shell] {reason}");
    reconcile_claude_code_revert(app, RevertThen::Report);
    send_event(app, RuntimeEvent::State(SidecarState::Failed));
}

fn should_apply_give_up_effects(
    _history_lock: &std::sync::MutexGuard<'_, CrashHistory>,
    endpoint: &ManagedEndpoint,
    crashed_generation: u64,
) -> bool {
    endpoint.is_latest(crashed_generation)
}

fn should_coalesce_respawn_request(
    restarting: &SidecarRestarting,
    stopping_generation: Option<u64>,
) -> bool {
    stopping_generation.is_none() && restarting.in_progress()
}

fn schedule_crash_restart(app: &AppHandle, crashed: u64, delay: Duration) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        let superseded = app.state::<RuntimeExiting>().get()
            || !app.state::<ManagedEndpoint>().is_latest(crashed)
            || app.state::<Sidecar>().generation().is_some();
        if superseded {
            eprintln!(
                "[shell] automatic restart skipped: the sidecar was started or stopped since"
            );
            return;
        }
        if let Err(err) = spawn_generation(&app, true) {
            report_respawn_spawn_failure(&app, &err);
            app.state::<CrashSupervisor>().lock().give_up();
        }
    });
}

fn handle_sidecar_stdout(app: &AppHandle, spawn: &SpawnGeneration, identifier: &str, raw: &str) {
    let line = raw.trim();
    if let Some(payload) = line.strip_prefix(READY_MARKER) {
        let ready = match serde_json::from_str::<SidecarReady>(payload.trim()) {
            Ok(ready) => ready,
            Err(err) => {
                eprintln!("[shell] ignored malformed sidecar ready line: {err}");
                return;
            }
        };
        if let Err(reason) = validate_ready(&ready, spawn, identifier) {
            eprintln!("[shell] ignored invalid sidecar ready line: {reason}");
            return;
        }

        let endpoints = app.state::<ManagedEndpoint>();
        if !endpoints.is_pending(spawn.generation) {
            return;
        }
        if *app.state::<AppProfile>() != AppProfile::Production {
            let persisted = app_data_dir(app)
                .ok_or_else(|| std::io::Error::other("the app-data directory is not resolved"))
                .and_then(|data_dir| write_preferred_port(&data_dir, ready.port));
            if let Err(err) = persisted {
                let reason = format!("could not persist preferred sidecar port: {err}");
                eprintln!("[shell] {reason}");
                app.state::<LastSidecarError>().set(Some(reason));
                endpoints.expire_pending(spawn.generation);
                app.state::<SidecarFailureStop>().begin(spawn.generation);
                kill_sidecar(app);
                send_event(app, RuntimeEvent::State(SidecarState::Failed));
                return;
            }
        }
        if !endpoints.has_capability(ready.port) {
            if let Err(err) = register_remote_capability(app, ready.port) {
                let reason = format!("could not register sidecar capability: {err}");
                eprintln!("[shell] {reason}");
                app.state::<LastSidecarError>().set(Some(reason));
                endpoints.expire_pending(spawn.generation);
                app.state::<SidecarFailureStop>().begin(spawn.generation);
                kill_sidecar(app);
                send_event(app, RuntimeEvent::State(SidecarState::Failed));
                return;
            }
            endpoints.mark_capability(ready.port);
        }
        if endpoints.activate(spawn.generation, ready.port) {
            // Running: an earlier failure reason no longer applies.
            app.state::<LastSidecarError>().set(None);
            if spawn.recovery {
                eprintln!("[shell] sidecar restarted after a crash");
                let announce = app
                    .state::<CrashSupervisor>()
                    .lock()
                    .recovered(std::time::Instant::now());
                if announce {
                    send_event(app, RuntimeEvent::RecoveredFromCrash);
                }
            }
            send_event(
                app,
                RuntimeEvent::Ready(SidecarEndpoint {
                    generation: spawn.generation,
                    port: ready.port,
                }),
            );
        }
        return;
    }

    if let Some(message) = line.strip_prefix(BOOT_STATUS_MARKER) {
        send_event(app, RuntimeEvent::BootStatus(message.trim().to_string()));
    } else if !raw.is_empty() {
        println!("[maximal] {raw}");
    }
}

fn register_remote_capability(app: &AppHandle, port: u16) -> tauri::Result<()> {
    let capability = CapabilityBuilder::new(format!("sidecar-loopback-{port}"))
        .local(false)
        .remote(format!("http://localhost:{port}/*"))
        .windows([SETTINGS_WINDOW_LABEL, DASHBOARD_WINDOW_LABEL])
        .permission("core:default")
        .permission("core:window:default")
        .permission("core:window:allow-start-dragging")
        .permission("core:window:allow-internal-toggle-maximize")
        .permission("opener:default")
        .permission("default");
    app.add_capability(capability)
}

/// What happens after the shell's Claude Code revert.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RevertThen {
    /// The shell is quitting anyway: only log a failure.
    Nothing,
    /// The shell stays up over a stopped sidecar: a failure is reported
    /// (`RuntimeEvent::ClaudeCodeRevertFailed`), because Claude Code is left
    /// pointing at a proxy that isn't there.
    Report,
    /// A development shell: exit with code 1 once the revert finishes.
    Exit,
}

/// Run `maximal app claude-code --disable` as a one-shot sidecar command,
/// when the proxy sidecar stopped without reaching its own graceful revert
/// and won't be restarted. Best-effort: a missing binary, a non-zero exit or
/// a 5 s timeout is logged, and reported when `then` says so. Fire-and-forget
/// on a Tokio task so the Terminated handler stays synchronous.
fn reconcile_claude_code_revert(app: &AppHandle, then: RevertThen) {
    let finish = move |app: &AppHandle, ok: bool| match then {
        RevertThen::Exit => send_event(app, RuntimeEvent::Exit(1)),
        RevertThen::Report if !ok => send_event(app, RuntimeEvent::ClaudeCodeRevertFailed),
        RevertThen::Report | RevertThen::Nothing => {}
    };
    let command = match (app.shell().sidecar("maximal"), app_data_dir(app)) {
        (Ok(c), Some(data_dir)) => c
            .args(["app", "claude-code", "--disable"])
            .envs(sidecar_env(&data_dir)),
        (Ok(_), None) => {
            eprintln!("[shell] could not build claude-code revert command: the app-data directory is not resolved");
            finish(app, false);
            return;
        }
        (Err(err), _) => {
            eprintln!("[shell] could not build claude-code revert command: {err}");
            finish(app, false);
            return;
        }
    };
    let (mut events, child) = match ContainedChild::spawn(command) {
        Ok(spawned) => spawned,
        Err(err) => {
            eprintln!("[shell] claude-code revert failed to start: {err}");
            finish(app, false);
            return;
        }
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let completed = tokio::time::timeout(Duration::from_secs(5), async {
            let mut stderr = String::new();
            while let Some(event) = events.recv().await {
                match event {
                    CommandEvent::Stderr(chunk) if stderr.len() < 4096 => {
                        stderr.push_str(&String::from_utf8_lossy(&chunk));
                    }
                    CommandEvent::Terminated(payload) => {
                        return (payload.code, stderr);
                    }
                    _ => {}
                }
            }
            (None, stderr)
        })
        .await;

        let ok = match completed {
            Ok((Some(0), _)) => {
                eprintln!("[shell] reverted Claude Code base URL after the sidecar stopped");
                true
            }
            Ok((code, stderr)) => {
                eprintln!("[shell] claude-code revert exited {code:?}: {stderr}");
                false
            }
            Err(_) => {
                eprintln!("[shell] claude-code revert exceeded 5s; terminating it");
                child.kill();
                false
            }
        };
        finish(&app, ok);
    });
}

/// Pull a human-readable failure reason out of a sidecar stderr chunk, or
/// None if nothing in it looks like an error. consola's fancy reporter prints
/// errors as ` ERROR  <message>` (and a bracketed `[error] <message>` in
/// basic mode); we take the text after that tag, first line only, trimmed and
/// length-capped so a stack trace can't blow up the splash/notification.
pub(super) fn extract_error_reason(chunk: &str) -> Option<String> {
    for raw in chunk.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        // Find the error tag in either consola style; take what follows.
        let after = line
            .find("ERROR")
            .map(|i| &line[i + "ERROR".len()..])
            .or_else(|| line.find("[error]").map(|i| &line[i + "[error]".len()..]));
        if let Some(rest) = after {
            let msg = rest.trim_start_matches([' ', ':', ']']).trim();
            if !msg.is_empty() {
                let capped: String = msg.chars().take(180).collect();
                return Some(capped);
            }
        }
    }
    None
}

/// Graceful sidecar shutdown.
///
/// `CommandChild::kill()` is intentionally the hard-stop path (and, with
/// process groups enabled, ends the sidecar's non-detached process tree). That
/// gives the Bun-compiled sidecar no chance to flush logs, close its listening socket, or
/// shut down its rate-limit/state caches cleanly. We want a real
/// graceful protocol:
///
///   1. Send SIGTERM. The sidecar installs a SIGTERM handler at boot
///      that runs `server.close(true)` and flushes consola before
///      exiting 0 — see src/start.ts.
///   2. Wait up to 3s for the child to exit on its own. We do this on
///      a background thread so this function can stay synchronous
///      (called from `RunEvent::ExitRequested`, which doesn't await).
///   3. If the child is still around (still in our `Sidecar` state)
///      after 3s, escalate to SIGKILL via `CommandChild::kill()`.
///
/// On Windows there is no SIGTERM to send through this API. The primary Quit
/// path asks the authenticated sidecar endpoint to shut down before calling
/// this fallback. `taskkill /PID <pid>` without `/F` still requests a polite
/// close where Windows can deliver one, but a console-less Bun process is not
/// guaranteed to receive that as `SIGTERM`/`SIGINT`. We therefore treat this
/// path as bounded containment and escalate to `CommandChild::kill()` after
/// the grace period. If taskkill cannot be spawned we fall straight through
/// to the hard kill so Quit never hangs.
///
/// Returns false when there was no sidecar to stop, so no Terminated event
/// will follow.
pub(super) fn kill_sidecar(app: &AppHandle) -> bool {
    let Some(child) = app.state::<Sidecar>().take() else {
        return false;
    };

    #[cfg(unix)]
    {
        // Capture the PID before handing the child off to the
        // escalation task. `CommandChild::pid()` returns u32; libc::kill
        // wants i32.
        let pid = child.pid() as i32;

        // SAFETY: `libc::kill` is an FFI call to the POSIX kill(2)
        // syscall. It's safe for any pid value — if the pid is invalid
        // or has already exited, kill returns -1 with errno=ESRCH and
        // does nothing. We deliberately ignore the return: the only
        // failure mode we care about (child already dead) is fine.
        unsafe {
            libc::kill(pid, libc::SIGTERM);
        }

        // MOVE the old child into the escalation thread — do NOT put it back
        // in the shared Sidecar slot. respawn_sidecar calls spawn_sidecar
        // immediately after us, which set()s the REPLACEMENT child into that
        // slot; if this escalation re-read the slot it would SIGKILL the FRESH
        // sidecar ~3s after a restart (the proxy would vanish from its port and
        // the whole UI would "Load failed" — the account-switch/sign-in/
        // sign-out reboot bug). Holding the specific old child here SIGKILLs
        // only it. On Unix dropping the child does NOT kill its process, so
        // leaving the slot empty until spawn_sidecar fills it is safe.
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            // No-op if the SIGTERM above already made it exit.
            child.kill();
        });
    }

    #[cfg(not(unix))]
    {
        // Windows bounded-stop fallback: `taskkill` WITHOUT `/F` requests a
        // polite close where the target exposes one, and `/T` includes its
        // process tree. A console-less Bun process is not guaranteed to run
        // its signal handlers here, so the normal Quit path first requests
        // authenticated HTTP shutdown. If taskkill will not launch, skip
        // straight to the hard kill below.
        let pid = child.pid();
        #[cfg(target_os = "windows")]
        {
            #[cfg(windows)]
            use std::os::windows::process::CommandExt;
            use std::process::Command;
            // CREATE_NO_WINDOW: don't flash a console for the helper.
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let mut cmd = Command::new("taskkill");
            cmd.args(["/PID", &pid.to_string(), "/T"]);
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            if let Err(err) = cmd.spawn() {
                eprintln!("[shell] taskkill spawn failed ({err}); hard-killing");
            }
        }

        // Escalate to SIGKILL-equivalent after the grace period, mirroring
        // the Unix path. MOVE the child into the thread (do NOT return it to
        // the shared Sidecar slot) so a respawn that fills the slot with a
        // fresh child isn't killed by this escalation ~3s later.
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            // No-op if the graceful close above already made it exit.
            child.kill();
        });
    }
    true
}

/// One-shot fetch of `/settings/api/auth/github/status` against the
/// local sidecar, scoped to the rejection sidecar. Returns
/// `Some(Option<...>)` to distinguish "endpoint replied" (the
/// sidecar may or may not have a rejection) from "endpoint unreachable"
/// (silent skip — don't churn the tray icon on a transient).
pub(super) async fn fetch_rejection(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
) -> Option<Option<RejectionSnapshot>> {
    let key = app.state::<ShellApiKey>().value().to_owned();
    let resp = client.get(url).header("x-api-key", key).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let payload: serde_json::Value = resp.json().await.ok()?;
    Some(parse_rejection_from_status(&payload))
}

fn parse_rejection_from_status(payload: &serde_json::Value) -> Option<RejectionSnapshot> {
    let obj = payload.get("last_upstream_rejection")?.as_object()?;
    let message = obj.get("message")?.as_str()?.to_owned();
    let status = obj.get("status")?.as_u64()? as u16;
    let at = obj.get("at")?.as_str()?.to_owned();
    let remediation_url = obj
        .get("remediation_url")
        .and_then(|v| v.as_str())
        .map(str::to_owned);
    Some(RejectionSnapshot {
        message,
        status,
        at,
        remediation_url,
    })
}

/// What a sidecar `/settings/api/update-status` payload says.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum UpdateCheck {
    /// A definitive answer: Some = a newer release to offer, None = up to
    /// date (or checks are disabled).
    Resolved(Option<UpdateSnapshot>),
    /// Checks are on but the sidecar couldn't resolve a version yet (offline
    /// at launch, a CDN blip). Nothing to apply; retry sooner.
    Unresolved,
}

/// Classify an update-status payload. Pure, so the tray's decision is
/// testable without a running sidecar.
pub(super) fn parse_update_status(payload: &serde_json::Value) -> UpdateCheck {
    let available = payload
        .get("update_available")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let latest = payload
        .get("latest")
        .and_then(serde_json::Value::as_str)
        .filter(|v| !v.is_empty());
    if let (true, Some(latest)) = (available, latest) {
        let url = payload
            .get("url")
            .and_then(serde_json::Value::as_str)
            .unwrap_or(UPDATE_PAGE_URL);
        let apt_command = payload
            .get("update_command")
            .and_then(serde_json::Value::as_str)
            .filter(|c| !c.is_empty())
            .map(str::to_owned);
        return UpdateCheck::Resolved(Some(UpdateSnapshot {
            latest: latest.to_owned(),
            url: url.to_owned(),
            apt_command,
        }));
    }
    let enabled = payload
        .get("enabled")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(true);
    let failed = payload.get("last_error").is_some_and(|e| !e.is_null());
    if enabled && latest.is_none() && failed {
        UpdateCheck::Unresolved
    } else {
        UpdateCheck::Resolved(None)
    }
}

/// GET an update-status URL against the sidecar. None on any transient
/// failure (unreachable / non-2xx / unparseable).
pub(super) async fn fetch_update_payload(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
) -> Option<serde_json::Value> {
    let key = app.state::<ShellApiKey>().value().to_owned();
    let resp = match client.get(url).header("x-api-key", key).send().await {
        Ok(r) if r.status().is_success() => r,
        _ => return None,
    };
    resp.json().await.ok()
}

/// How a user-asked update check ended: what the tray tells them.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum ManualCheck {
    /// A newer release exists (the tray item and the notification say so).
    Available(UpdateSnapshot),
    /// Current. Carries the running version for the notice.
    UpToDate(String),
    /// `config.checkUpdates` is off: the sidecar didn't look.
    Disabled,
    /// The sidecar couldn't say (unreachable, or the manifest couldn't be
    /// read). Never reported as "up to date".
    Failed,
}

/// Classify the answer to a forced check. Pure, so it is testable without a
/// running sidecar. Builds on `parse_update_status`; the one difference from
/// the poll is that an answer carrying `last_error` is a failed check even
/// when an older result is still known, because the user asked for a fresh one.
pub(super) fn manual_check_outcome(payload: Option<&serde_json::Value>) -> ManualCheck {
    let Some(payload) = payload else {
        return ManualCheck::Failed;
    };
    let enabled = payload
        .get("enabled")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(true);
    if !enabled {
        return ManualCheck::Disabled;
    }
    if payload.get("last_error").is_some_and(|e| !e.is_null()) {
        return ManualCheck::Failed;
    }
    match parse_update_status(payload) {
        UpdateCheck::Resolved(Some(snapshot)) => ManualCheck::Available(snapshot),
        UpdateCheck::Resolved(None) => payload
            .get("current")
            .and_then(serde_json::Value::as_str)
            .filter(|v| !v.is_empty())
            .map_or(ManualCheck::Failed, |v| ManualCheck::UpToDate(v.to_owned())),
        UpdateCheck::Unresolved => ManualCheck::Failed,
    }
}

/// The sidecar's update-status URL; `force` asks for a fresh check instead of
/// the cached one.
pub(super) fn update_status_endpoint(endpoint: SidecarEndpoint, force: bool) -> String {
    let base = endpoint.http_url("/settings/api/update-status");
    if force {
        format!("{base}?force=1")
    } else {
        base
    }
}
pub(super) async fn fetch_setup_status(
    client: &reqwest::Client,
    url: &str,
) -> Option<SetupStatusResponse> {
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.json::<SetupStatusResponse>().await.ok()
}
#[cfg(target_os = "windows")]
async fn request_sidecar_shutdown(app: &AppHandle) -> bool {
    let Some(endpoint) = app.state::<ManagedEndpoint>().current() else {
        return false;
    };
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            eprintln!("[shell] could not build sidecar shutdown client: {error}");
            return false;
        }
    };
    let response = client
        .post(endpoint.http_url("/_internal/shutdown"))
        .header("x-api-key", app.state::<ShellApiKey>().value().to_owned())
        .send()
        .await;
    match response {
        Ok(response) if response.status().is_success() => true,
        Ok(response) => {
            eprintln!(
                "[shell] sidecar rejected graceful shutdown with {}",
                response.status()
            );
            false
        }
        Err(error) => {
            eprintln!("[shell] sidecar graceful shutdown request failed: {error}");
            false
        }
    }
}

/// Stop the sidecar and wait for its termination event. `SidecarHandoff`
/// prevents that event from independently exiting or changing the shell while
/// an update or the Windows Quit path owns the surrounding lifecycle.
pub(super) async fn stop_sidecar_and_wait(app: &AppHandle) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.state::<SidecarHandoff>().arm(tx);

    #[cfg(target_os = "windows")]
    let graceful_request_sent = request_sidecar_shutdown(app).await;
    #[cfg(not(target_os = "windows"))]
    let graceful_request_sent = false;

    let waiting_for_exit = graceful_request_sent || kill_sidecar(app);
    if waiting_for_exit
        && tokio::time::timeout(SIDECAR_STOP_TIMEOUT, rx)
            .await
            .is_err()
    {
        eprintln!("[shell] sidecar still running after {SIDECAR_STOP_TIMEOUT:?}");
        if graceful_request_sent {
            // The endpoint accepted the request but did not complete it. Retake
            // the exact managed child and let the existing bounded-stop path,
            // plus Windows Job Object containment, finish the teardown.
            kill_sidecar(app);
        }
    }
    // Disarm, so a later exit (after a failed install) is handled normally.
    app.state::<SidecarHandoff>().take();
}
/// Re-run the startup sequence from the Failed/Stopped state: clear any
/// lingering sidecar, flip back to Starting, respawn, and restart polling.
/// This is the recovery path for a transient startup failure (slow first
/// boot, a port held by something that has since let go, a one-off crash) —
/// without it, the only way out of Failed was to quit and relaunch the whole
/// app, a dead-end for a menu-bar utility the user expects to "just run."
///
/// Only acts from Failed/Stopped so a stray click while healthy can't tear
/// down a working sidecar. Reuses kill_sidecar's SIGTERM→SIGKILL path to
/// reap any half-dead child before respawning so we don't leak a process or
/// collide on the selected port.
pub(super) fn retry_startup(app: &AppHandle) {
    let current = app.state::<AppStatus>().get();
    if !matches!(current, SidecarState::Failed | SidecarState::Stopped) {
        return;
    }
    eprintln!("[shell] retry startup requested");
    respawn_sidecar(app);
}

/// Tear down the running sidecar and boot a fresh one. The reap→respawn→poll
/// core shared by the tray-driven `retry_startup` (recovery from Failed) and
/// the `restart_sidecar` command (a deliberate reboot for account switch /
/// sign-out — we reconstruct from the on-disk config rather than mutating the
/// running instance, so no in-process auth state can leak across the change).
/// Callers gate WHEN this is allowed; this function always reboots and gives
/// the replacement a fresh automatic-restart budget.
pub(super) fn respawn_sidecar(app: &AppHandle) {
    // A deliberate reboot supersedes the earlier crash loop. This belongs in
    // the shared core so Settings recovery, tray Retry, account changes and a
    // failed update install cannot revive a process with an exhausted budget.
    app.state::<CrashSupervisor>().reset();

    // Clear the previous failure reason so a stale message can't haunt this
    // attempt (it would otherwise reappear on the splash/notification if the
    // respawn also fails before printing its own error).
    app.state::<LastSidecarError>().set(None);

    // Serialize overlapping deliberate reboot requests: while one request has
    // already begun replacing an older generation, another request with no
    // current managed child coalesces into that in-flight replacement.
    let restarting = app.state::<SidecarRestarting>();
    let stopping_generation = app.state::<Sidecar>().generation();
    if should_coalesce_respawn_request(&restarting, stopping_generation) {
        eprintln!("[shell] sidecar respawn already in progress; coalescing request");
        return;
    }

    // Mark this exact generation as an intentional restart BEFORE SIGTERM, so
    // a replacement that exits first cannot consume the old process's handoff.
    if let Some(generation) = stopping_generation {
        restarting.begin(generation);
    }

    // Reap the current child (healthy, hung, or mid-crash). Every replacement
    // requests the already-selected port; it does not depend on `--replace` for
    // profile handoff.
    let waiting_for_exit = kill_sidecar(app);
    send_event(app, RuntimeEvent::State(SidecarState::Starting));
    if waiting_for_exit {
        // The matching Terminated event starts the replacement after the old
        // listener has actually released the persisted port.
        return;
    }
    if let Some(generation) = stopping_generation {
        restarting.consume(generation);
    }
    if let Err(err) = spawn_sidecar(app) {
        report_respawn_spawn_failure(app, &err);
    }

    // The replacement generation starts polling after its validated ready line.
}

#[cfg(test)]
mod tests {
    use super::extract_error_reason;

    #[test]
    fn sidecars_get_only_the_maximal_env_names() {
        use std::ffi::OsStr;
        use std::path::Path;

        let env = super::sidecar_env(Path::new("/data/maximal"));
        assert_eq!(
            env,
            [
                ("MAXIMAL_HOST", OsStr::new("127.0.0.1")),
                ("MAXIMAL_CONFIG_DIR", OsStr::new("/data/maximal")),
            ]
        );
    }

    #[test]
    fn config_dir_prefers_the_new_name_and_falls_back_to_the_old_one() {
        use super::config_dir_from_env;
        use std::ffi::OsString;

        fn env(
            pairs: &'static [(&'static str, &'static str)],
        ) -> impl Fn(&str) -> Option<OsString> {
            move |name| {
                pairs
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| OsString::from(value))
            }
        }
        let both = &[("MAXIMAL_CONFIG_DIR", "/new"), ("COPILOT_API_HOME", "/old")];
        assert_eq!(config_dir_from_env(env(both)), Some("/new".into()));
        let new_empty = &[("MAXIMAL_CONFIG_DIR", ""), ("COPILOT_API_HOME", "/old")];
        assert_eq!(config_dir_from_env(env(new_empty)), Some("/old".into()));
        assert_eq!(
            config_dir_from_env(env(&[("COPILOT_API_HOME", "/old")])),
            Some("/old".into())
        );
        assert_eq!(config_dir_from_env(env(&[("COPILOT_API_HOME", "")])), None);
        assert_eq!(config_dir_from_env(env(&[])), None);
    }

    #[test]
    fn plugin_attention_becomes_one_tray_entry_per_action() {
        use super::{parse_attention, parse_attention_menu_id};

        let entries = parse_attention(&serde_json::json!({
            "attention": [{
                "plugin": "figjam",
                "name": "FigJam",
                "summary": "A FigJam panel (\"lynx\") wants to connect",
                "actions": [
                    { "id": "approve-lynx-1a2b3c4d", "label": "Approve \"lynx\"" },
                    { "id": "deny-lynx-1a2b3c4d", "label": "Deny \"lynx\"", "kind": "secondary" },
                    { "id": "bad id/../x", "label": "Skipped" },
                    { "label": "No id" }
                ]
            }, { "name": "No plugin id", "actions": [] }]
        }));
        let texts: Vec<String> = entries.iter().map(|e| e.menu_text()).collect();
        assert_eq!(texts, ["FigJam: Approve \"lynx\"", "FigJam: Deny \"lynx\""]);
        assert_eq!(
            parse_attention_menu_id(&entries[0].menu_id()),
            Some(("figjam", "approve-lynx-1a2b3c4d"))
        );
    }

    #[test]
    fn nothing_waiting_or_a_bad_payload_is_no_entries() {
        use super::parse_attention;

        assert!(parse_attention(&serde_json::json!({ "attention": [] })).is_empty());
        assert!(parse_attention(&serde_json::json!({ "plugins": [] })).is_empty());
        assert!(parse_attention(&serde_json::json!(null)).is_empty());
    }

    #[test]
    fn only_plugin_action_menu_ids_parse_as_attention() {
        use super::parse_attention_menu_id;

        assert_eq!(parse_attention_menu_id("settings"), None);
        assert_eq!(parse_attention_menu_id("plugin-action:figjam"), None);
        assert_eq!(parse_attention_menu_id("plugin-action:fig/jam:x"), None);
        assert_eq!(parse_attention_menu_id("plugin-action::x"), None);
    }

    #[test]
    fn attention_state_reports_changes_only() {
        use super::{AttentionEntry, PluginAttention};

        let state = PluginAttention::new();
        assert!(!state.set(Vec::new()));
        let entry = AttentionEntry {
            plugin: "figjam".into(),
            plugin_name: "FigJam".into(),
            action: "approve-x".into(),
            label: "Approve".into(),
        };
        assert!(state.set(vec![entry.clone()]));
        assert!(!state.set(vec![entry]));
        assert!(state.set(Vec::new()));
        assert!(state.get().is_empty());
    }

    #[test]
    fn classifies_profiles_from_the_final_identifier() {
        use super::{AppProfile, PRODUCTION_IDENTIFIER};
        assert_eq!(
            AppProfile::from_identifier(PRODUCTION_IDENTIFIER),
            AppProfile::Production
        );
        assert_eq!(
            AppProfile::from_identifier("co.stuffbucket.maximal.dev.maximal-0123abcd"),
            AppProfile::Development
        );
        assert_eq!(
            AppProfile::from_identifier("co.stuffbucket.maximal.test.unit"),
            AppProfile::Test
        );
        assert_eq!(
            AppProfile::from_identifier("com.example.unknown"),
            AppProfile::Development
        );
        assert_eq!(AppProfile::Production.initial_port(), 4141);
        assert_eq!(AppProfile::Development.initial_port(), 0);
        assert_eq!(AppProfile::Test.initial_port(), 0);
    }

    #[test]
    fn preserves_the_existing_localhost_webview_origin() {
        use super::SidecarEndpoint;
        let endpoint = SidecarEndpoint {
            generation: 1,
            port: 4141,
        };
        assert_eq!(endpoint.browser_origin(), "http://localhost:4141");
    }

    #[test]
    fn restarts_after_crashes_with_backoff_then_gives_up() {
        use super::{CrashDecision, CrashHistory, CRASH_RESTART_DELAYS};
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let mut history = CrashHistory::default();
        let delays: Vec<Duration> = (0..4u64)
            .map(
                |i| match history.record_crash(start + Duration::from_secs(10 * i)) {
                    CrashDecision::Restart { attempt, delay } => {
                        assert_eq!(attempt as u64, i + 1);
                        delay
                    }
                    CrashDecision::GiveUp => panic!("gave up after {i} crashes"),
                },
            )
            .collect();
        assert_eq!(delays, CRASH_RESTART_DELAYS.to_vec());
        assert_eq!(
            delays,
            [0, 2, 5, 15].map(Duration::from_secs).to_vec(),
            "immediately, then 2 s, 5 s and 15 s"
        );
        assert!(!history.gave_up());
        assert_eq!(
            history.record_crash(start + Duration::from_secs(40)),
            CrashDecision::GiveUp
        );
        assert!(history.gave_up());
    }

    #[test]
    fn a_deliberate_respawn_restores_the_crash_budget() {
        use super::{CrashDecision, CrashSupervisor};
        use std::time::{Duration, Instant};
        let supervisor = CrashSupervisor::new();
        let start = Instant::now();
        for i in 0..5 {
            supervisor
                .lock()
                .record_crash(start + Duration::from_secs(i));
        }
        assert!(supervisor.gave_up());

        supervisor.reset();

        assert_eq!(
            supervisor
                .lock()
                .record_crash(start + Duration::from_secs(5)),
            CrashDecision::Restart {
                attempt: 1,
                delay: Duration::ZERO,
            }
        );
    }

    #[test]
    fn crashes_older_than_the_window_stop_counting() {
        use super::{CrashDecision, CrashHistory, CRASH_WINDOW};
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let mut history = CrashHistory::default();
        for i in 0..4u64 {
            history.record_crash(start + Duration::from_secs(i));
        }
        // Two minutes after the first four, a crash is the first again.
        assert_eq!(
            history.record_crash(start + CRASH_WINDOW + Duration::from_secs(4)),
            CrashDecision::Restart {
                attempt: 1,
                delay: Duration::ZERO
            }
        );
        // A sidecar that crashes now and then is restarted every time.
        let mut sparse = CrashHistory::default();
        for i in 0..20u32 {
            let at = start + CRASH_WINDOW * i;
            assert!(matches!(
                sparse.record_crash(at),
                CrashDecision::Restart { attempt: 1, .. }
            ));
        }
        assert!(!sparse.gave_up());
    }

    #[test]
    fn a_single_quick_recovery_is_quiet_and_repeats_are_announced_once() {
        use super::{CrashHistory, CRASH_WINDOW};
        use std::time::{Duration, Instant};
        let start = Instant::now();
        let mut history = CrashHistory::default();
        history.record_crash(start);
        assert!(!history.recovered(start + Duration::from_secs(1)));
        history.record_crash(start + Duration::from_secs(30));
        assert!(history.recovered(start + Duration::from_secs(33)));
        history.record_crash(start + Duration::from_secs(40));
        assert!(
            !history.recovered(start + Duration::from_secs(46)),
            "one announcement per window"
        );
        // Long after, a lone crash is quiet again.
        let later = start + CRASH_WINDOW * 3;
        history.record_crash(later);
        assert!(!history.recovered(later + Duration::from_secs(1)));
    }

    #[test]
    fn a_restart_resumes_only_the_state_the_crash_interrupted() {
        use super::{CrashHistory, SidecarState};
        let mut history = CrashHistory::default();
        assert!(
            !history.resumes(SidecarState::RunningUnauthenticated),
            "no crash"
        );
        history.crashed_while(SidecarState::RunningUnauthenticated);
        assert!(!history.resumes(SidecarState::Starting));
        assert!(history.resumes(SidecarState::RunningUnauthenticated));
        assert!(
            !history.resumes(SidecarState::RunningUnauthenticated),
            "once"
        );
        // A restart that comes back signed out after running signed in is
        // news, not a resume.
        history.crashed_while(SidecarState::RunningAuthenticated);
        assert!(!history.resumes(SidecarState::RunningUnauthenticated));
        // A crash before the restart got running keeps the earlier state.
        history.crashed_while(SidecarState::RunningAuthenticated);
        history.crashed_while(SidecarState::Starting);
        assert!(history.resumes(SidecarState::RunningAuthenticated));
    }

    #[test]
    fn tells_unexpected_exits_from_deliberate_ones() {
        use super::{classify_exit, AppProfile, ExitFacts, ExitKind};
        let crash_after_running = ExitFacts {
            handed_off: false,
            failure_stop: false,
            restarting: false,
            exiting: false,
            clean: false,
            was_ready: true,
            recovery: false,
            profile: AppProfile::Production,
        };
        assert_eq!(classify_exit(crash_after_running), ExitKind::Crashed);
        let test_build = ExitFacts {
            profile: AppProfile::Test,
            ..crash_after_running
        };
        assert_eq!(classify_exit(test_build), ExitKind::Crashed);
        // A restart that dies before it is ready is part of the same crash loop.
        let restart_died = ExitFacts {
            was_ready: false,
            recovery: true,
            ..crash_after_running
        };
        assert_eq!(classify_exit(restart_died), ExitKind::Crashed);

        // Deliberate stops never restart it.
        let deliberate = [
            (
                ExitFacts {
                    handed_off: true,
                    ..crash_after_running
                },
                ExitKind::HandedOff,
            ),
            (
                ExitFacts {
                    failure_stop: true,
                    ..crash_after_running
                },
                ExitKind::FailureStop,
            ),
            (
                ExitFacts {
                    restarting: true,
                    ..crash_after_running
                },
                ExitKind::Replace,
            ),
            (
                ExitFacts {
                    clean: true,
                    ..crash_after_running
                },
                ExitKind::Shutdown,
            ),
            (
                ExitFacts {
                    exiting: true,
                    ..crash_after_running
                },
                ExitKind::Quitting,
            ),
        ];
        for (facts, expected) in deliberate {
            assert_eq!(classify_exit(facts), expected, "{facts:?}");
        }
        // Never running is a failed start, and development shells keep exiting.
        let never_ready = ExitFacts {
            was_ready: false,
            ..crash_after_running
        };
        assert_eq!(classify_exit(never_ready), ExitKind::StartFailed);
        let development = ExitFacts {
            profile: AppProfile::Development,
            ..crash_after_running
        };
        assert_eq!(classify_exit(development), ExitKind::StartFailed);
    }

    #[test]
    fn a_crash_reason_is_this_process_s_own_and_recent() {
        use super::{describe_exit, reason_for_exit, LastSidecarError, SidecarError};
        use std::time::{Duration, Instant};
        let now = Instant::now();
        let line = |generation: u64, age: u64| SidecarError {
            reason: "port 4141 is in use".into(),
            generation,
            at: now - Duration::from_secs(age),
        };
        assert_eq!(
            reason_for_exit(Some(&line(3, 2)), 3, now).as_deref(),
            Some("port 4141 is in use")
        );
        assert_eq!(
            reason_for_exit(Some(&line(3, 3600)), 3, now),
            None,
            "hours old"
        );
        assert_eq!(
            reason_for_exit(Some(&line(2, 1)), 3, now),
            None,
            "an earlier process"
        );
        assert_eq!(reason_for_exit(None, 3, now), None);

        assert_eq!(
            describe_exit(None, Some(9)),
            "The proxy was stopped by signal 9"
        );
        assert_eq!(describe_exit(Some(1), None), "The proxy exited with code 1");

        // The stale-reason bug: an old line no longer becomes the reason.
        let last = LastSidecarError::new();
        last.note(1, "an error from this morning".into());
        let reason = last.settle_for_exit(
            1,
            now + Duration::from_secs(3 * 3600),
            describe_exit(None, Some(9)),
        );
        assert_eq!(reason, "The proxy was stopped by signal 9");
        assert_eq!(
            last.get().as_deref(),
            Some("The proxy was stopped by signal 9")
        );
        // A fresh line is kept.
        last.note(2, "out of memory".into());
        let reason = last.settle_for_exit(2, Instant::now(), describe_exit(Some(1), None));
        assert_eq!(reason, "out of memory");
        // Getting ready clears it.
        last.set(None);
        assert_eq!(last.get(), None);
    }

    #[test]
    fn failure_stop_is_scoped_to_one_generation() {
        use super::SidecarFailureStop;
        let failures = SidecarFailureStop::new();
        failures.begin(7);
        assert!(!failures.consume(6));
        assert!(failures.consume(7));
        assert!(!failures.consume(7));
    }

    #[test]
    fn stale_crash_give_up_is_ignored_after_a_newer_generation_starts() {
        use super::{should_apply_give_up_effects, AppProfile, CrashSupervisor, ManagedEndpoint};

        let supervisor = CrashSupervisor::new();
        let history = supervisor.lock();
        let endpoints = ManagedEndpoint::new();
        let crashed = endpoints.begin_generation(AppProfile::Test, false);
        assert!(
            should_apply_give_up_effects(&history, &endpoints, crashed.generation),
            "current generation still owns the give-up effects"
        );

        let replacement = endpoints.begin_generation(AppProfile::Test, false);
        assert!(replacement.generation > crashed.generation);
        assert!(
            !should_apply_give_up_effects(&history, &endpoints, crashed.generation),
            "once a newer generation starts, the old crash give-up is stale"
        );
    }

    #[test]
    fn give_up_effects_hold_the_crash_lock_until_they_finish() {
        use super::{should_apply_give_up_effects, AppProfile, CrashSupervisor, ManagedEndpoint};
        use std::{sync::Arc, time::Duration};

        let supervisor = Arc::new(CrashSupervisor::new());
        let history = supervisor.lock();

        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        let supervisor_for_reset = Arc::clone(&supervisor);
        std::thread::spawn(move || {
            let _ = ready_tx.send(());
            supervisor_for_reset.reset();
            let _ = done_tx.send(());
        });

        ready_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("reset thread started");
        assert!(
            done_rx.recv_timeout(Duration::from_millis(20)).is_err(),
            "respawn reset must block while give-up work holds the crash lock"
        );

        let endpoints = ManagedEndpoint::new();
        let crashed = endpoints.begin_generation(AppProfile::Test, false);
        assert!(should_apply_give_up_effects(&history, &endpoints, crashed.generation));
        assert!(
            done_rx.recv_timeout(Duration::from_millis(20)).is_err(),
            "lock is still held through the give-up generation check"
        );

        drop(history);
        done_rx
            .recv_timeout(Duration::from_secs(1))
            .expect("respawn reset unblocked once give-up finished");
    }

    #[test]
    fn coalesces_overlapping_deliberate_respawn_requests() {
        use super::{should_coalesce_respawn_request, SidecarRestarting};

        let restarting = SidecarRestarting::new();
        restarting.begin(41);

        assert!(
            should_coalesce_respawn_request(&restarting, None),
            "no managed child + in-flight replacement => coalesce"
        );
        assert!(
            !should_coalesce_respawn_request(&restarting, Some(41)),
            "the request that owns generation 41 is not coalesced"
        );

        assert!(restarting.consume(41));
        assert!(!should_coalesce_respawn_request(&restarting, None));
    }

    #[test]
    fn deliberate_respawn_failures_record_last_sidecar_error() {
        use super::{record_respawn_spawn_failure, LastSidecarError};

        let last = LastSidecarError::new();
        let error = tauri::Error::Anyhow(std::io::Error::other("spawn denied").into());
        let reason = record_respawn_spawn_failure(&last, &error);
        assert!(reason.starts_with("could not restart the proxy:"));
        assert!(reason.contains("spawn denied"));
        assert_eq!(last.get().as_deref(), Some(reason.as_str()));
    }

    #[test]
    fn parses_chunked_ready_lines_and_validates_every_field() {
        use super::{validate_ready, SidecarReady, SpawnGeneration, StdoutLines, READY_MARKER};
        let spawn = SpawnGeneration {
            generation: 1,
            requested_port: 0,
            nonce: "secret".into(),
            recovery: false,
        };
        let mut lines = StdoutLines::default();
        assert!(lines
            .push(b"noise\n@@MAX")
            .iter()
            .any(|line| line == "noise"));
        let parsed = lines.push(
            b"IMAL_READY@@{\"protocol\":1,\"host\":\"127.0.0.1\",\"port\":43210,\"instanceId\":\"co.stuffbucket.maximal.dev.maximal-1\",\"nonce\":\"secret\"}\n",
        );
        let payload = parsed[0].strip_prefix(READY_MARKER).unwrap();
        let ready: SidecarReady = serde_json::from_str(payload).unwrap();
        assert!(validate_ready(&ready, &spawn, "co.stuffbucket.maximal.dev.maximal-1").is_ok());

        let mut invalid = ready;
        invalid.protocol = 2;
        assert!(validate_ready(&invalid, &spawn, "co.stuffbucket.maximal.dev.maximal-1").is_err());
        invalid.protocol = 1;
        invalid.nonce = "wrong".into();
        assert!(validate_ready(&invalid, &spawn, "co.stuffbucket.maximal.dev.maximal-1").is_err());
        invalid.nonce = "secret".into();
        invalid.host = "0.0.0.0".into();
        assert!(validate_ready(&invalid, &spawn, "co.stuffbucket.maximal.dev.maximal-1").is_err());
        invalid.host = "127.0.0.1".into();
        invalid.instance_id = "other".into();
        assert!(validate_ready(&invalid, &spawn, "co.stuffbucket.maximal.dev.maximal-1").is_err());

        invalid.instance_id = "co.stuffbucket.maximal.dev.maximal-1".into();
        let fixed = SpawnGeneration {
            generation: 2,
            requested_port: 4141,
            nonce: "secret".into(),
            recovery: false,
        };
        assert!(validate_ready(&invalid, &fixed, "co.stuffbucket.maximal.dev.maximal-1").is_err());
    }

    #[test]
    fn persists_the_profile_preferred_port() {
        use super::{read_preferred_port, write_preferred_port};
        let dir = std::env::temp_dir().join(format!("maximal-port-test-{}", super::random_hex()));
        write_preferred_port(&dir, 43210).unwrap();
        assert_eq!(read_preferred_port(&dir), Some(43210));
        std::fs::write(dir.join("sidecar-port"), "0\n").unwrap();
        assert_eq!(read_preferred_port(&dir), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reuses_the_selected_port_for_later_generations() {
        use super::{AppProfile, ManagedEndpoint};
        let endpoints = ManagedEndpoint::new();
        let first = endpoints.begin_generation(AppProfile::Development, false);
        assert_eq!(first.requested_port, 0);
        assert!(endpoints.activate(first.generation, 43210));
        let second = endpoints.begin_generation(AppProfile::Development, false);
        assert_eq!(second.requested_port, 43210);
        assert!(!endpoints.activate(first.generation, 43211));
    }

    #[test]
    fn ready_watchdog_ignores_a_generation_after_it_stops() {
        use super::{AppProfile, ManagedEndpoint};
        let endpoints = ManagedEndpoint::new();
        let generation = endpoints.begin_generation(AppProfile::Test, false);
        assert!(endpoints.is_pending(generation.generation));
        assert!(endpoints.activate(generation.generation, 43210));
        endpoints.clear_generation(generation.generation);
        assert!(!endpoints.is_pending(generation.generation));
        assert!(!endpoints.expire_pending(generation.generation));
    }

    #[test]
    fn retries_a_persisted_port_only_before_registering_a_capability() {
        use super::{AppProfile, ManagedEndpoint};
        let endpoints = ManagedEndpoint::new();
        endpoints.set_preferred_port(Some(43210));
        let first = endpoints.begin_generation(AppProfile::Development, false);
        assert_eq!(first.requested_port, 43210);
        assert!(endpoints.prepare_dynamic_retry(first.generation, 43210));
        assert_eq!(
            endpoints
                .begin_generation(AppProfile::Development, false)
                .requested_port,
            0
        );

        let endpoints = ManagedEndpoint::new();
        endpoints.set_preferred_port(Some(43210));
        let first = endpoints.begin_generation(AppProfile::Development, false);
        endpoints.mark_capability(43210);
        assert!(!endpoints.prepare_dynamic_retry(first.generation, 43210));
    }

    #[test]
    fn classifies_update_status_payloads() {
        use super::{parse_update_status, UpdateCheck, UpdateSnapshot};
        let available = serde_json::json!({
            "current": "0.4.36", "latest": "0.4.40", "update_available": true,
            "url": "https://mxml.sh/", "enabled": true,
            "checked_at": "2026-10-27T00:00:00.000Z", "last_error": null
        });
        assert_eq!(
            parse_update_status(&available),
            UpdateCheck::Resolved(Some(UpdateSnapshot {
                latest: "0.4.40".into(),
                url: "https://mxml.sh/".into(),
                apt_command: None,
            }))
        );
        // An apt install: the sidecar names the apt command and the Linux guide.
        let apt = serde_json::json!({
            "latest": "0.4.40", "update_available": true,
            "url": "https://example.invalid/linux#update",
            "update_command": "sudo apt update && sudo apt install --only-upgrade maximal maximal-desktop"
        });
        assert_eq!(
            parse_update_status(&apt),
            UpdateCheck::Resolved(Some(UpdateSnapshot {
                latest: "0.4.40".into(),
                url: "https://example.invalid/linux#update".into(),
                apt_command: Some(
                    "sudo apt update && sudo apt install --only-upgrade maximal maximal-desktop"
                        .into()
                ),
            }))
        );
        // No URL in the payload: fall back to the download page root.
        let no_url = serde_json::json!({ "latest": "0.4.40", "update_available": true });
        assert_eq!(
            parse_update_status(&no_url),
            UpdateCheck::Resolved(Some(UpdateSnapshot {
                latest: "0.4.40".into(),
                url: "https://mxml.sh/".into(),
                apt_command: None,
            }))
        );
        let current = serde_json::json!({
            "latest": "0.4.36", "update_available": false, "enabled": true,
            "last_error": null
        });
        assert_eq!(parse_update_status(&current), UpdateCheck::Resolved(None));
        let disabled = serde_json::json!({
            "latest": null, "update_available": false, "enabled": false,
            "last_error": null
        });
        assert_eq!(parse_update_status(&disabled), UpdateCheck::Resolved(None));
        // The sidecar answered but couldn't reach the manifest yet: retry sooner.
        let unresolved = serde_json::json!({
            "latest": null, "update_available": false, "enabled": true,
            "last_error": "network error: offline"
        });
        assert_eq!(parse_update_status(&unresolved), UpdateCheck::Unresolved);
        // A later failure that still knows the latest version is a real answer.
        let stale_ok = serde_json::json!({
            "latest": "0.4.36", "update_available": false, "enabled": true,
            "last_error": "manifest fetch returned HTTP 503"
        });
        assert_eq!(parse_update_status(&stale_ok), UpdateCheck::Resolved(None));
        // "available" without a version is not offerable.
        let no_version = serde_json::json!({ "latest": "", "update_available": true });
        assert_eq!(
            parse_update_status(&no_version),
            UpdateCheck::Resolved(None)
        );
    }

    #[test]
    fn says_what_a_manual_update_check_found() {
        use super::{manual_check_outcome, ManualCheck, UpdateSnapshot};
        let available = serde_json::json!({
            "current": "0.4.36", "latest": "0.4.40", "update_available": true,
            "url": "https://mxml.sh/", "enabled": true, "last_error": null
        });
        assert_eq!(
            manual_check_outcome(Some(&available)),
            ManualCheck::Available(UpdateSnapshot {
                latest: "0.4.40".into(),
                url: "https://mxml.sh/".into(),
                apt_command: None,
            })
        );
        let current = serde_json::json!({
            "current": "0.4.36", "latest": "0.4.36", "update_available": false,
            "enabled": true, "last_error": null
        });
        assert_eq!(
            manual_check_outcome(Some(&current)),
            ManualCheck::UpToDate("0.4.36".into())
        );
        // Checks are off: the sidecar didn't look, so it can't say "up to date".
        let disabled = serde_json::json!({
            "current": "0.4.36", "latest": null, "update_available": false,
            "enabled": false, "last_error": null
        });
        assert_eq!(manual_check_outcome(Some(&disabled)), ManualCheck::Disabled);
        // The manifest couldn't be read.
        let unresolved = serde_json::json!({
            "current": "0.4.36", "latest": null, "update_available": false,
            "enabled": true, "last_error": "network error: offline"
        });
        assert_eq!(manual_check_outcome(Some(&unresolved)), ManualCheck::Failed);
        // A failed fresh check still carries the last known result; the user
        // asked for a fresh one, so it is a failure, not "up to date".
        let stale = serde_json::json!({
            "current": "0.4.36", "latest": "0.4.36", "update_available": false,
            "enabled": true, "last_error": "manifest fetch returned HTTP 503"
        });
        assert_eq!(manual_check_outcome(Some(&stale)), ManualCheck::Failed);
        // The sidecar couldn't be asked at all.
        assert_eq!(manual_check_outcome(None), ManualCheck::Failed);
        // Nothing to name in the notice: don't claim a version.
        let no_current = serde_json::json!({
            "latest": "0.4.36", "update_available": false, "enabled": true
        });
        assert_eq!(manual_check_outcome(Some(&no_current)), ManualCheck::Failed);
    }

    #[test]
    fn asks_for_a_fresh_check_only_when_forced() {
        use super::{update_status_endpoint, SidecarEndpoint};
        let endpoint = SidecarEndpoint {
            generation: 1,
            port: 43210,
        };
        assert_eq!(
            update_status_endpoint(endpoint, false),
            "http://127.0.0.1:43210/settings/api/update-status"
        );
        assert_eq!(
            update_status_endpoint(endpoint, true),
            "http://127.0.0.1:43210/settings/api/update-status?force=1"
        );
    }

    #[test]
    fn dashboard_poll_interval_is_500ms_per_digit_capped_at_a_million() {
        use super::dashboard_poll_interval;
        use std::time::Duration;
        let at = |total: u64| {
            dashboard_poll_interval(&serde_json::json!({ "totals": { "total_tokens": total } }))
        };
        assert_eq!(at(0), Duration::from_millis(500));
        assert_eq!(at(9), Duration::from_millis(500));
        assert_eq!(at(10), Duration::from_millis(1_000));
        assert_eq!(at(999), Duration::from_millis(1_500));
        assert_eq!(at(1_000), Duration::from_millis(2_000));
        assert_eq!(at(999_999), Duration::from_millis(3_000));
        // From a million on: a flat 10 s.
        assert_eq!(at(1_000_000), Duration::from_secs(10));
        assert_eq!(at(1_072_727), Duration::from_secs(10));
        // No totals in the payload (no usage yet): treated as 0.
        assert_eq!(
            dashboard_poll_interval(&serde_json::json!({})),
            Duration::from_millis(500)
        );
    }

    #[test]
    fn extracts_consola_fancy_error() {
        // consola's fancy reporter (the form the sidecar prints under Tauri).
        let chunk = " ERROR  Could not free :4141 (last known pid 55355). \
                     Stop the holding process manually and retry.";
        let reason = extract_error_reason(chunk).expect("should extract");
        assert!(reason.starts_with("Could not free :4141"));
        assert!(!reason.contains("ERROR"));
    }

    #[test]
    fn extracts_consola_basic_error() {
        let chunk = "[error] Port 4141 is already in use by another process.";
        let reason = extract_error_reason(chunk).expect("should extract");
        assert_eq!(reason, "Port 4141 is already in use by another process.");
    }

    #[test]
    fn picks_the_error_line_out_of_a_multiline_chunk() {
        let chunk = "ℹ Starting maximal…\n\
                     ℹ Source revision: abc1234\n\
                     ERROR: bootstrap failed\n";
        let reason = extract_error_reason(chunk).expect("should extract");
        assert_eq!(reason, "bootstrap failed");
    }

    #[test]
    fn ignores_non_error_output() {
        assert_eq!(extract_error_reason("ℹ Web-tools executor: Ollama"), None);
        assert_eq!(extract_error_reason(""), None);
    }

    #[test]
    fn caps_runaway_length() {
        let long = format!("ERROR {}", "x".repeat(500));
        let reason = extract_error_reason(&long).expect("should extract");
        assert!(reason.chars().count() <= 180);
    }
}
