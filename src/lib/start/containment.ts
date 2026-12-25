/**
 * On Windows the desktop app puts the sidecar in a kill-on-close Job Object
 * just after spawning it, so the sidecar and everything it starts die with the
 * app. A process started before that assignment would escape the job, so the
 * sidecar blocks here, before it can start any, until the app writes a byte to
 * its stdin. The app side is `ContainedChild` in
 * shell/src-tauri/src/sidecar_runtime.rs.
 */
import fs from "node:fs"

export function awaitContainment(): void {
  if (!process.env.MAXIMAL_SIDECAR_AWAIT_CONTAINMENT) return
  Reflect.deleteProperty(process.env, "MAXIMAL_SIDECAR_AWAIT_CONTAINMENT")
  // stdin closed without a byte: the app is gone.
  if (!readGoAhead()) process.exit(1)
}

/** Synchronous on purpose: nothing else in this process runs until it returns. */
function readGoAhead(): boolean {
  try {
    return fs.readSync(0, Buffer.alloc(1)) === 1
  } catch {
    // Windows reports a closed pipe as an error, not as zero bytes.
    return false
  }
}
