/**
 * "Restart Claude": Claude Desktop reads its gateway profile only at launch,
 * so when Maximal rewrites the applied profile in the background (a new port
 * at boot, a rotated key, the MCP entry added or removed) a running Desktop
 * keeps the old values until it is quit and reopened.
 *
 * `told` is what the applied profile said when the person last learned about
 * it: at boot (what a running Desktop may have loaded), after the Settings
 * toggle (whose own dialog says to restart), or at the last notice. A
 * background write that leaves the profile saying something else (gateway
 * URL, key or MCP set) notifies once. Writes come in bursts (the gateway
 * profile, then the MCP entry), so the check runs once the burst settles.
 */

import os from "node:os"

import { appName } from "~/apps/notices"
import { notifyUser } from "~/lib/notify/notify-user"

import { getClaude3pDir, isConfigLibraryApplied, Library } from "./config"

const SETTLE_MS = 1_000

let told: string | null = null
let pending: ReturnType<typeof setTimeout> | null = null

/** What the applied profile says that Desktop acts on, or null when none
 *  is applied. */
function appliedGateway(home: string): string | null {
  const lib = new Library(getClaude3pDir(home))
  const profile = lib.profile(lib.meta.appliedId)
  if (!profile) return null
  return JSON.stringify([
    profile.inferenceGatewayBaseUrl ?? null,
    profile.inferenceGatewayApiKey ?? null,
    profile.managedMcpServers ?? [],
  ])
}

function cancel(): void {
  if (pending) clearTimeout(pending)
  pending = null
}

/** Remember the applied profile as the one the person knows about. Boot
 *  calls it before re-applying; the Settings toggle after its change. */
export function desktopProfileKnown(home: string = os.homedir()): void {
  cancel()
  told = appliedGateway(home)
}

/** Tell the person to restart Desktop now if Maximal's applied profile says
 *  something they weren't told about. */
export function checkDesktopRestart(home: string = os.homedir()): void {
  cancel()
  if (!isConfigLibraryApplied(home)) return
  const current = appliedGateway(home)
  if (current === null || current === told) return
  told = current
  notifyUser({
    code: "restart-claude-desktop",
    params: { app: appName("claude-desktop") },
    message:
      "Maximal updated Claude Desktop's settings. If Claude Desktop is open, quit and reopen it to keep using Maximal.",
    // `told` already makes it once per profile.
    cooldownMs: 0,
  })
}

/** Maximal rewrote Desktop's profile in the background: check once the
 *  burst of writes settles. */
export function desktopProfileChanged(home: string = os.homedir()): void {
  cancel()
  pending = setTimeout(() => checkDesktopRestart(home), SETTLE_MS)
  pending.unref()
}
