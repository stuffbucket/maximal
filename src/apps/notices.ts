/**
 * Notices about the client apps Maximal routes, for a change the person
 * would otherwise find only by opening Settings. Each lands on the app's row
 * in Integrations → Apps, whose connect dialog says what is in the way.
 *
 * - `app-conflict`: routing the person turned on couldn't be applied in the
 *   background (at boot or after a key change): the app's config has a
 *   setting Maximal doesn't own, Maximal's own block was edited, or a file
 *   can't be read or written. The same conflict comes back at every launch,
 *   so the last one told is remembered per app in `app-notices.json` and told
 *   again only after it cleared or changed.
 * - `app-owned-elsewhere`: another Maximal profile took the app over, so this
 *   profile switched its own routing off. Turning the intent off makes it a
 *   one-time event; nothing needs remembering.
 *
 * Best-effort: a missing or unwritable file never affects routing.
 */

import fs from "node:fs"
import path from "node:path"

import { notifyUser } from "~/lib/notify/notify-user"
import { atomicWriteJson } from "~/lib/platform/atomic-json"
import { parseJsonText } from "~/lib/platform/json-text"
import { PATHS } from "~/lib/platform/paths"

/** The apps whose routing reconciles in the background. */
export type RoutedAppId = "claude-code" | "claude-desktop" | "codex" | "pi"

/** The names the Apps rows show (HarnessRow calls Claude Desktop "Claude"). */
const APP_NAMES: Record<RoutedAppId, string> = {
  "claude-code": "Claude Code",
  "claude-desktop": "Claude",
  codex: "Codex CLI",
  pi: "Pi",
}

export function appName(appId: RoutedAppId): string {
  return APP_NAMES[appId]
}

type Told = Partial<Record<RoutedAppId, string>>

function toldPath(): string {
  return path.join(PATHS.APP_DIR, "app-notices.json")
}

function readTold(): Told {
  try {
    const parsed = parseJsonText(fs.readFileSync(toldPath(), "utf8"))
    if (typeof parsed !== "object" || parsed === null) return {}
    const conflicts = (parsed as { conflicts?: unknown }).conflicts
    return typeof conflicts === "object" && conflicts !== null ? conflicts : {}
  } catch {
    return {}
  }
}

function writeTold(conflicts: Told): void {
  try {
    atomicWriteJson(toldPath(), { conflicts })
  } catch {
    // Best-effort: worst case the person is told again at the next launch.
  }
}

/**
 * Routing for `appId` is on but couldn't be applied. `conflict` names the
 * condition (an `AppEntry` conflict, a skip reason, or `error`): the person is
 * told once per app and condition, across launches.
 */
export function reportAppConflict(
  appId: RoutedAppId,
  conflict: string,
  detail: string,
): void {
  const told = readTold()
  if (told[appId] === conflict) return
  writeTold({ ...told, [appId]: conflict })
  const app = appName(appId)
  notifyUser({
    code: "app-conflict",
    params: { appId, app },
    message: `Maximal couldn't update ${app}'s settings (${detail}), so ${app} may not be going through Maximal. Open Settings → Integrations → Apps to fix it.`,
    cooldownMs: 0,
  })
}

/** Routing for `appId` was applied, or isn't wanted: the next conflict is
 *  news again. */
export function clearAppConflict(appId: RoutedAppId): void {
  const told = readTold()
  if (!(appId in told)) return
  const { [appId]: _cleared, ...rest } = told
  writeTold(rest)
}

/** Another Maximal profile owns `appId`'s routing, so this profile turned
 *  its own intent off. */
export function reportAppOwnedElsewhere(appId: RoutedAppId): void {
  clearAppConflict(appId)
  const app = appName(appId)
  notifyUser({
    code: "app-owned-elsewhere",
    params: { appId, app },
    message: `Another Maximal profile on this computer now routes ${app}, so this one switched ${app} off. Open Settings → Integrations → Apps to connect it here again.`,
  })
}
