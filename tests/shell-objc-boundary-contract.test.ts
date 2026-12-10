import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"

/**
 * On macOS a Rust panic must not unwind into an Objective-C frame (undefined
 * behavior) or out of wry's `extern "C"` custom-protocol handler (an abort).
 * These checks keep the shell's unguarded native callbacks behind
 * `guard_objc_boundary` and every Tauri command off the IPC handler's thread.
 */

const SRC_DIR = resolve(import.meta.dir, "../shell/src-tauri/src")
const SOURCES = readdirSync(SRC_DIR)
  .filter((name) => name.endsWith(".rs"))
  .map((name) => ({
    name,
    text: readFileSync(resolve(SRC_DIR, name), "utf8"),
  }))
const LIB_RS = readFileSync(resolve(SRC_DIR, "lib.rs"), "utf8")
const OBJC_BOUNDARY_RS = readFileSync(
  resolve(SRC_DIR, "objc_boundary.rs"),
  "utf8",
)

/**
 * Commands allowed to stay synchronous, each with the reason. A sync command
 * runs inline inside wry's `extern "C"` IPC handler, where a panic aborts the
 * app, so an entry also needs its body wrapped in `guard_objc_boundary`.
 */
const SYNC_COMMAND_ALLOWLIST: Record<string, string> = {}

/** Drop whole-line `//` comments so prose can't satisfy or trip a check. */
function stripLineComments(source: string): string {
  return source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n")
}

const COMMAND =
  /#\[tauri::command(?:\(([^)]*)\))?\]\s*(?:#\[[^\]]*\]\s*)*(?:pub(?:\([^)]*\))?\s+)?(async\s+)?fn\s+(\w+)/gu

/** Names of `#[tauri::command]` functions that run synchronously. */
function syncCommands(source: string): Array<string> {
  return [...stripLineComments(source).matchAll(COMMAND)]
    .filter(([, args = "", asyncFn]) => {
      const asyncAttr = args.split(",").some((arg) => arg.trim() === "async")
      return !asyncAttr && !asyncFn
    })
    .map((match) => match[3])
}

/** How many `.on_page_load(` closures don't start with the guard. */
function unguardedPageLoads(source: string): number {
  const code = stripLineComments(source)
  const all = code.match(/\.on_page_load\(/gu)?.length ?? 0
  const guarded =
    code.match(
      /\.on_page_load\(\s*(?:move\s+)?\|[^|]*\|\s*\{\s*guard_objc_boundary\(/gu,
    )?.length ?? 0
  return all - guarded
}

function reopenIsGuarded(source: string): boolean {
  const code = stripLineComments(source)
  if (!code.includes("RunEvent::Reopen")) return true
  return /RunEvent::Reopen\s*\{[^}]*\}\s*=>\s*guard_objc_boundary\(/u.test(code)
}

/** The `.setup(...)` call's text, up to the builder's `.build(`. */
function setupCall(source: string): string {
  const code = stripLineComments(source)
  const start = code.indexOf(".setup(")
  if (start === -1) return ""
  const end = code.indexOf(".build(context)", start)
  return code.slice(start, end === -1 ? undefined : end)
}

function setupIsGuarded(source: string): boolean {
  const call = setupCall(source)
  return (
    /guard_objc_boundary\(\s*"setup"/u.test(call)
    && call.includes("setup_shell(")
    && call.includes("exit_after_failed_setup(")
    // The closure itself must never return Err: Tauri panics on it.
    && !/\?\s*;/u.test(call)
    && /Ok\(\(\)\)\s*\}\s*\)\s*$/u.test(call.trim())
  )
}

describe("shell Objective-C panic boundaries", () => {
  test("every Tauri command runs on the async runtime", () => {
    const offenders = SOURCES.flatMap(({ name, text }) =>
      syncCommands(text)
        .filter((command) => !(command in SYNC_COMMAND_ALLOWLIST))
        .map((command) => `${name}: ${command}`),
    )
    expect(offenders).toEqual([])
  })

  test("allowlisted sync commands have a reason and still exist", () => {
    const all = new Set(SOURCES.flatMap(({ text }) => syncCommands(text)))
    for (const [command, reason] of Object.entries(SYNC_COMMAND_ALLOWLIST)) {
      expect(reason.trim().length).toBeGreaterThan(0)
      expect(all.has(command)).toBe(true)
    }
  })

  test("the Reopen arm and every page-load closure go through the guard", () => {
    expect(LIB_RS).toContain("RunEvent::Reopen")
    expect(reopenIsGuarded(LIB_RS)).toBe(true)
    expect(LIB_RS).toContain(".on_page_load(")
    for (const { text } of SOURCES) expect(unguardedPageLoads(text)).toBe(0)
  })

  test("setup is wrapped and exits cleanly instead of returning Err", () => {
    expect(setupIsGuarded(LIB_RS)).toBe(true)
    expect(LIB_RS).not.toContain("install_tray(app.handle())?")
    expect(LIB_RS).not.toMatch(/app_data_dir\(\)\?/u)
  })

  test("the guard catches the unwind", () => {
    expect(OBJC_BOUNDARY_RS).toContain("catch_unwind(AssertUnwindSafe(f))")
  })
})

describe("the boundary checks catch violations", () => {
  test("a sync command is reported, async forms are not", () => {
    const source = `
#[tauri::command]
fn sync_one(app: AppHandle) {}

/// docs
#[tauri::command(rename_all = "snake_case")]
pub(crate) fn sync_two() -> bool { true }

#[tauri::command(async)]
fn threaded(app: AppHandle) {}

#[tauri::command]
async fn awaited(app: AppHandle) {}

// #[tauri::command]
// fn commented_out() {}
`
    expect(syncCommands(source)).toEqual(["sync_one", "sync_two"])
  })

  test("an unguarded page-load closure is counted", () => {
    const source = `
    .on_page_load(|window, payload| {
        guard_objc_boundary("a", (), || {})
    })
    .on_page_load(|window, payload| {
        if payload.event() == PageLoadEvent::Finished {}
    })`
    expect(unguardedPageLoads(source)).toBe(1)
  })

  test("an unguarded Reopen arm is reported", () => {
    expect(
      reopenIsGuarded(`RunEvent::Reopen { has_visible_windows, .. } => {
            open_settings_window(app_handle, None);
        }`),
    ).toBe(false)
    expect(
      reopenIsGuarded(`RunEvent::Reopen { has_visible_windows, .. } => guard_objc_boundary("reopen", (), || {
        })`),
    ).toBe(true)
  })

  test("an unwrapped setup is reported", () => {
    expect(
      setupIsGuarded(`.setup(move |app| {
            install_tray(app.handle())?;
            Ok(())
        })
        .build(context)`),
    ).toBe(false)
    expect(
      setupIsGuarded(`.setup(move |app| {
            let outcome = guard_objc_boundary("setup", Err(String::new()), move || setup_shell(app));
            if let Err(reason) = outcome { exit_after_failed_setup(&handle, &reason); }
            Ok(())
        })
        .build(context)`),
    ).toBe(true)
  })
})
