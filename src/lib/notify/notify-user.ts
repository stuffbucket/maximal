/**
 * `notifyUser`: the one way the sidecar tells the person something happened
 * in the background, as an OS notification the menu-bar shell shows.
 *
 * A notice names a registered code (./codes.ts: its wording and route), the
 * English message (what the shell shows for a code it has no wording for, and
 * what headless Maximal logs), the params the wording fills in, the level of
 * attention it asks for, and the target: the exact point in Maximal's window a
 * click on it opens (./target.ts). It is queued for the shell
 * (~/lib/plugins/notices), which takes the queue every 5 s.
 *
 * **Dedupe.** A notice with the same `dedupeKey` as one sent less than
 * `cooldownMs` ago is dropped, so a condition checked on every poll notifies
 * once per cooldown, not once per poll. `resolveNotice(dedupeKey)` says the
 * condition is over: the next notice with that key goes out at once.
 *
 * **No shell.** Without a menu-bar shell (a headless `maximal start`, the Linux
 * service) nothing would take the queue, so the message is logged at warn
 * level instead, under the same dedupe.
 */

import type { PluginGatewayEvent } from "@stuffbucket/maximal-plugin-sdk/gateway"

import consola from "consola"

import {
  type NoticeLevel,
  NoticeTarget,
  type ShellNotice,
} from "~/lib/config/settings-types"
import { isAppConnected } from "~/lib/os-notifications"
import { queueNotice } from "~/lib/plugins/notices"
import { state } from "~/lib/runtime-state/state"

import {
  NOTICE_CODES,
  type NoticeCode,
  type NoticeCodeSpec,
  isNoticeCode,
  pathMatchesRoute,
} from "./codes"
import { targetHash } from "./target"

/** How long a notice's `dedupeKey` holds back the next one by default. */
export const DEFAULT_COOLDOWN_MS = 30 * 60_000

/** Plugin notices are only held back from repeating in a burst. */
const PLUGIN_COOLDOWN_MS = 60_000

/** The dedupe memory keeps at most this many keys, forgetting the oldest. */
const MAX_DEDUPE_KEYS = 512

export interface NotifyUserOptions {
  code: NoticeCode
  /** English text: the wording for a shell that has none for `code`, and
   *  the line headless Maximal logs. */
  message: string
  /** What the code's wording fills in (see `NOTICE_CODES[code].params`). */
  params?: Record<string, string>
  /** Where a click opens Maximal; it must match `NOTICE_CODES[code].route`. */
  target: NoticeTarget
  /** Default: the code's level. */
  level?: NoticeLevel
  /** Notices with the same key are one condition. Default:
   *  `<source>:<code>:<target hash>`. */
  dedupeKey?: string
  /** How long a sent notice holds back the next with its key. Default 30
   *  minutes; `Infinity` holds until `resolveNotice`. */
  cooldownMs?: number
  /** Who raises it. Default: Maximal itself. */
  source?: { id: string; name: string }
}

/** What became of a notice: queued for the shell, dropped as a repeat,
 *  logged because no shell is running, or refused as malformed. */
export type NotifyOutcome = "queued" | "deduped" | "logged" | "invalid"

const MAXIMAL_SOURCE = { id: "maximal", name: "Maximal" } as const

let clock: () => number = Date.now
/** When each key last went out, oldest first. */
const sentAt = new Map<string, number>()

/** Whether a menu-bar shell is taking notices: it started this sidecar (it
 *  passes its key at spawn), or something took the queue recently. */
function shellIsTaking(now: number): boolean {
  return state.shellApiKey !== undefined || isAppConnected(now)
}

/** A target fits a code when it has the code's route, a focus exactly when
 *  the code names one, and the code's `open`. */
export function targetFitsCode(
  target: NoticeTarget,
  spec: NoticeCodeSpec,
): boolean {
  return (
    pathMatchesRoute(target.path, spec.route)
    && (target.focus !== undefined) === spec.focus
    && target.open === spec.open
  )
}

/** Record `key` as sent now, unless it went out less than `cooldownMs` ago. */
function claim(key: string, cooldownMs: number, now: number): boolean {
  const last = sentAt.get(key)
  if (last !== undefined && now - last < cooldownMs) return false
  sentAt.delete(key)
  sentAt.set(key, now)
  if (sentAt.size > MAX_DEDUPE_KEYS) {
    const oldest = sentAt.keys().next().value
    if (oldest !== undefined) sentAt.delete(oldest)
  }
  return true
}

function deliver(
  notice: ShellNotice,
  key: string,
  cooldownMs: number,
): NotifyOutcome {
  const now = clock()
  if (!claim(key, cooldownMs, now)) return "deduped"
  if (!shellIsTaking(now)) {
    consola.warn(
      `Notice for the person (no Maximal app is running to show it): ${notice.message}`,
    )
    return "logged"
  }
  queueNotice(notice)
  return "queued"
}

/** Tell the person something, as an OS notification. See the module doc. */
export function notifyUser(options: NotifyUserOptions): NotifyOutcome {
  const spec: NoticeCodeSpec = NOTICE_CODES[options.code]
  const source = options.source ?? MAXIMAL_SOURCE
  const parsed = NoticeTarget.safeParse(options.target)
  if (!parsed.success || !targetFitsCode(parsed.data, spec)) {
    consola.error(
      `notifyUser: target ${JSON.stringify(options.target)} doesn't fit code "${options.code}" (route ${spec.route}); the notice is dropped`,
    )
    return "invalid"
  }
  const target = parsed.data
  return deliver(
    {
      plugin: source.id,
      name: source.name,
      code: options.code,
      message: options.message,
      params: { ...options.params },
      level: options.level ?? spec.level,
      target,
    },
    options.dedupeKey ?? `${source.id}:${options.code}:${targetHash(target)}`,
    options.cooldownMs ?? DEFAULT_COOLDOWN_MS,
  )
}

/** The condition behind `dedupeKey` is over; the next notice with that key
 *  goes out at once. */
export function resolveNotice(dedupeKey: string): void {
  sentAt.delete(dedupeKey)
}

/**
 * A plugin's notice (`ctx.surface.notify`, carried by a `notice` gateway
 * event). Plugins don't choose a target: a click opens the plugin's page in
 * Connectors, and a registered code adds what it opens there (a FigJam
 * pairing request). `connector` defaults to the plugin's name for the
 * wording.
 */
export function notifyFromPlugin(
  event: PluginGatewayEvent,
  displayName: string,
): NotifyOutcome {
  if (event.type !== "notice" || !event.notice) return "invalid"
  const { code, message } = event.notice
  const params: Record<string, string> = {
    connector: displayName,
    ...event.notice.params,
  }
  const spec =
    isNoticeCode(code) && NOTICE_CODES[code].route === "connectors/:id" ?
      NOTICE_CODES[code]
    : undefined
  const target = NoticeTarget.safeParse({
    surface: "settings",
    path: `connectors/${event.pluginId}`,
    ...(spec && "open" in spec ? { open: spec.open } : {}),
  })
  if (!target.success) return "invalid"
  const sortedParams = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&")
  return deliver(
    {
      plugin: event.pluginId,
      name: displayName,
      code,
      message,
      params,
      level: spec?.level ?? "informational",
      target: target.data,
    },
    `${event.pluginId}:${code}:${sortedParams}`,
    PLUGIN_COOLDOWN_MS,
  )
}

/** Forget every dedupe key and restore the clock. Tests only. */
export function __resetNotifyUserForTests(now?: () => number): void {
  sentAt.clear()
  clock = now ?? Date.now
}
