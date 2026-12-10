/**
 * `notifyUser`: the one way the sidecar tells the person something happened
 * in the background, as an OS notification the menu-bar shell shows.
 *
 * A notice names a registered code (./codes.ts) and the params that code
 * takes, plus the English message (what the shell shows for a code it has no
 * wording for, and what headless Maximal logs). Everything else follows from
 * the code: where a click on it opens Maximal (`noticeTargetFor`: the page,
 * the item and what to open), the level of attention it asks for, and the
 * dedupe key (the code and its identifying params). It is queued for the
 * shell (~/lib/plugins/notices), which takes the queue every 5 s.
 *
 * **Dedupe.** A notice with the same dedupe key as one sent less than
 * `cooldownMs` ago is dropped, so a condition checked on every poll notifies
 * once per cooldown, not once per poll. `resolveNotice(code, params)` says
 * the condition is over: the next such notice goes out at once.
 *
 * **No shell.** Without a menu-bar shell (a headless `maximal start`, the Linux
 * service) nothing would take the queue, so the message is logged at warn
 * level instead, under the same dedupe, unless the caller logs the condition
 * itself (`alreadyLogged`).
 */

import type { PluginGatewayEvent } from "@stuffbucket/maximal-plugin-sdk/gateway"

import consola from "consola"

import type { NoticeLevel, ShellNotice } from "~/lib/config/settings-types"

import { isAppConnected } from "~/lib/os-notifications"
import { queueNotice } from "~/lib/plugins/notices"
import { state } from "~/lib/runtime-state/state"

import {
  NOTICE_CODES,
  type NoticeCode,
  type NoticeCodeSpec,
  type NoticeParams,
  deriveTarget,
  identityParams,
  isNoticeCode,
} from "./codes"

/** How long a notice's dedupe key holds back the next one by default. */
export const DEFAULT_COOLDOWN_MS = 30 * 60_000

/** Plugin notices are only held back from repeating in a burst. */
const PLUGIN_COOLDOWN_MS = 60_000

/** The dedupe memory keeps at most this many keys, forgetting the oldest. */
const MAX_DEDUPE_KEYS = 512

/** The options for one code: `params` is typed by the code, so leaving out
 *  a param the code needs (its route's, its focus's) doesn't compile. */
export type NotifyUserOptions = {
  [C in NoticeCode]: {
    code: C
    params: NoticeParams<C>
    /** English text: the wording for a shell that has none for `code`, and
     *  the line headless Maximal logs. */
    message: string
    /** Default: the code's level. */
    level?: NoticeLevel
    /** How long a sent notice holds back the next with the same dedupe key.
     *  Default 30 minutes; `Infinity` holds until `resolveNotice`. */
    cooldownMs?: number
    /** Notices with the same key are one condition. Default: the code and
     *  its identifying params (`dedupeKeyFor`). Set it only to group
     *  differently. */
    dedupeKey?: string
    /** Who raises it. Default: Maximal itself. */
    source?: { id: string; name: string }
    /** The caller logs the condition itself, so without a shell nothing
     *  more is logged. */
    alreadyLogged?: boolean
  }
}[NoticeCode]

/** What became of a notice: queued for the shell, dropped as a repeat,
 *  logged because no shell is running, or refused because its params can't
 *  make a destination (a param that isn't a path segment). */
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

function keyFor(
  code: string,
  spec: NoticeCodeSpec,
  params: Readonly<Record<string, string | undefined>>,
): string {
  const identity = identityParams(spec).map((name) => params[name] ?? "")
  return [code, ...identity].join(":")
}

/** The default dedupe key of a notice: its code and identifying params
 *  (`rule-limit:<rule id>`). */
export function dedupeKeyFor<C extends NoticeCode>(
  code: C,
  params: NoticeParams<C>,
): string {
  return keyFor(code, NOTICE_CODES[code], params)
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
  {
    key,
    cooldownMs,
    alreadyLogged = false,
  }: { key: string; cooldownMs: number; alreadyLogged?: boolean },
): NotifyOutcome {
  const now = clock()
  if (!claim(key, cooldownMs, now)) return "deduped"
  if (!shellIsTaking(now)) {
    if (!alreadyLogged) {
      consola.warn(
        `Notice for the person (no Maximal app is running to show it): ${notice.message}`,
      )
    }
    return "logged"
  }
  queueNotice(notice)
  return "queued"
}

function stringParams(
  params: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined) out[name] = value
  }
  return out
}

/** Tell the person something, as an OS notification. See the module doc. */
export function notifyUser(options: NotifyUserOptions): NotifyOutcome {
  const { code } = options
  const params = options.params as Record<string, string | undefined>
  const spec: NoticeCodeSpec = NOTICE_CODES[code]
  const target = deriveTarget(spec, params)
  if (!target) {
    consola.error(
      `notifyUser: "${code}" params ${JSON.stringify(params)} can't make its destination (${spec.route}); the notice is dropped`,
    )
    return "invalid"
  }
  const source = options.source ?? MAXIMAL_SOURCE
  return deliver(
    {
      plugin: source.id,
      name: source.name,
      code,
      message: options.message,
      params: stringParams(params),
      level: options.level ?? spec.level,
      target,
    },
    {
      key: options.dedupeKey ?? keyFor(code, spec, params),
      cooldownMs: options.cooldownMs ?? DEFAULT_COOLDOWN_MS,
      alreadyLogged: options.alreadyLogged,
    },
  )
}

/** The condition behind a notice is over; the next one with the same dedupe
 *  key goes out at once. Give the code and its identifying params, or the
 *  `dedupeKey` the notice was sent with. */
export function resolveNotice<C extends NoticeCode>(
  code: C,
  params: NoticeParams<C>,
): void
export function resolveNotice(dedupeKey: string): void
export function resolveNotice(
  codeOrKey: string,
  params?: Readonly<Record<string, string | undefined>>,
): void {
  if (params === undefined || !isNoticeCode(codeOrKey)) {
    sentAt.delete(codeOrKey)
    return
  }
  sentAt.delete(keyFor(codeOrKey, NOTICE_CODES[codeOrKey], params))
}

/**
 * A plugin's notice (`ctx.surface.notify`, carried by a `notice` gateway
 * event). Plugins don't choose a destination: a registered code's is derived
 * like any other, with the plugin's id as `connectorId`; any other code opens
 * the plugin's page in Connectors. `connector` defaults to the plugin's name
 * for the wording.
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
    connectorId: event.pluginId,
  }
  const registered = isNoticeCode(code) ? NOTICE_CODES[code] : undefined
  const spec: NoticeCodeSpec =
    registered?.route === "connectors/:connectorId" ?
      registered
    : {
        params: ["connectorId"],
        surface: "settings",
        route: "connectors/:connectorId",
        level: "informational",
      }
  const target = deriveTarget(spec, params)
  if (!target) return "invalid"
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
      level: spec.level,
      target,
    },
    {
      key: `${event.pluginId}:${code}:${sortedParams}`,
      cooldownMs: PLUGIN_COOLDOWN_MS,
    },
  )
}

/** Forget every dedupe key and restore the clock. Tests only. */
export function __resetNotifyUserForTests(now?: () => number): void {
  sentAt.clear()
  clock = now ?? Date.now
}
