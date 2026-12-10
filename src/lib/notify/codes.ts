/**
 * Every notice code Maximal raises, with what its wording may use and where
 * a click on it leads. The shell words a code from the catalogs
 * (`native-notice-<code>-title` and `-body` in shell/src/i18n/*.json, plus
 * `-body-short` when the body uses an optional param); a code with no wording
 * shows the source's name and the English message. tests/notice-codes.test.ts
 * fails when a code here has no wording in every locale, or when its route is
 * missing from the Settings page's route table (shell/src/deep-link.ts).
 *
 * Adding a code: add it here, add its wording to all nine full catalogs, and
 * call `notifyUser` with a target matching `route`.
 */

import type { NoticeLevel, NoticeOpen } from "~/lib/config/settings-types"

export interface NoticeCodeSpec {
  /** The params the wording fills in; a name ending in `?` may be absent. */
  params: ReadonlyArray<string>
  /** The path every target for this code has; `:name` matches one segment
   *  (`connectors/:id`). */
  route: string
  /** Whether its targets name an item to focus. */
  focus: boolean
  /** What its targets open, if anything. */
  open?: NoticeOpen
  /** The level `notifyUser` uses when the caller gives none. */
  level: NoticeLevel
}

export const NOTICE_CODES = {
  // Connectors (packages/connector-kit). `connector` is the connector's name.
  connected: {
    params: ["connector", "account?"],
    route: "connectors/:id",
    focus: false,
    level: "none",
  },
  "sign-in-not-saved": {
    params: ["connector"],
    route: "connectors/:id",
    focus: false,
    level: "informational",
  },
  // FigJam (packages/plugin-figjam): a panel asks to pair.
  "figjam-pair-requested": {
    params: ["name", "board?"],
    route: "connectors/:id",
    focus: false,
    open: "request",
    level: "informational",
  },
  // Images (packages/plugin-images): Claude Code asks to make images.
  "images-approval-requested": {
    params: [],
    route: "connectors/:id",
    focus: false,
    open: "request",
    level: "informational",
  },
  // Budget rules (src/lib/budget/approvals.ts). `label` is the rule's name;
  // `used` and `limit` are formatted amounts.
  "rule-warning": {
    params: ["rule", "label", "used", "limit", "percent"],
    route: "rules",
    focus: true,
    level: "informational",
  },
  "rule-limit": {
    params: ["rule", "label", "used", "limit"],
    route: "rules",
    focus: true,
    level: "informational",
  },
  "rule-ask": {
    params: ["rule", "label", "used", "limit"],
    route: "rules",
    focus: true,
    level: "critical",
  },
  "rule-paused": {
    params: ["rule", "label", "used", "limit", "count"],
    route: "rules",
    focus: true,
    level: "critical",
  },
  // Settings → Appearance → Notifications → Send test notification.
  "notification-test": {
    params: ["testId"],
    route: "appearance",
    focus: true,
    level: "informational",
  },
} as const satisfies Record<string, NoticeCodeSpec>

export type NoticeCode = keyof typeof NOTICE_CODES

export function isNoticeCode(code: string): code is NoticeCode {
  return Object.hasOwn(NOTICE_CODES, code)
}

/** Whether `path` matches a route pattern (`connectors/:id`). */
export function pathMatchesRoute(path: string, route: string): boolean {
  const segments = path.split("/")
  const pattern = route.split("/")
  return (
    segments.length === pattern.length
    && pattern.every((part, i) => part.startsWith(":") || part === segments[i])
  )
}
