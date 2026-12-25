/**
 * Every notice code Maximal raises: the params its wording and destination
 * use, and where a click on it leads. `notifyUser` derives each notice's
 * target from its code and params (`noticeTargetFor`), so a caller names the
 * thing the notice is about and never builds a destination by hand.
 *
 * The shell words a code from the catalogs (`native-notice-<code>-title` and
 * `-body` in shell/src/i18n/*.json, plus `-body-short` when the body uses an
 * optional param); a code with no wording shows the source's name and the
 * English message. tests/notice-codes.test.ts fails when a code has no wording
 * in every locale or its route is missing from the Settings page's route table
 * (shell/src/deep-link.ts); tests/e2e/notice-targets.spec.ts opens every
 * code's derived target in the real page and checks it lands on the item.
 *
 * Adding a code: add it here, add its wording to all nine full catalogs, and
 * add a fixture for it to tests/e2e/notice-targets.spec.ts.
 */

import type {
  NoticeLevel,
  NoticeOpen,
  NoticeSurface,
  NoticeTarget,
} from "~/lib/config/settings-types"

export interface NoticeCodeSpec {
  /** The params a notice of this code carries; a name ending in `?` may be
   *  absent. */
  readonly params: ReadonlyArray<string>
  /** The window surface its target opens. */
  readonly surface: NoticeSurface
  /** The path its target opens; `:name` is filled from the required param
   *  `name` (`connectors/:connectorId`). */
  readonly route: string
  /** The required param naming the item on that page to scroll to and
   *  highlight (a rule's id), or a fixed item (`focusValue`). */
  readonly focusParam?: string
  readonly focusValue?: string
  /** What the target opens there. */
  readonly open?: NoticeOpen
  /** The params that tell two conditions of this code apart, for the default
   *  dedupe key. Default: the route's params and the focus param. */
  readonly identity?: ReadonlyArray<string>
  /** The level `notifyUser` uses when the caller gives none. */
  readonly level: NoticeLevel
}

export const NOTICE_CODES = {
  // Connectors (packages/connector-kit). `connector` is the connector's name.
  connected: {
    params: ["connectorId", "connector", "account?"],
    surface: "settings",
    route: "connectors/:connectorId",
    level: "none",
  },
  "sign-in-not-saved": {
    params: ["connectorId", "connector"],
    surface: "settings",
    route: "connectors/:connectorId",
    level: "informational",
  },
  // ── Connectors and the plugin runtime going quiet ──────────────────────
  // A working connector lost its sign-in, or a browser sign-in timed out or
  // was cancelled (packages/connector-kit/src/state.ts).
  "connector-sign-in-needed": {
    params: ["connectorId", "connector"],
    surface: "settings",
    route: "connectors/:connectorId",
    level: "informational",
  },
  // A working connector broke (connector-kit), or a plugin failed to start
  // (`lifecycle: failed`, src/lib/plugins/runtime.ts).
  "connector-error": {
    params: ["connectorId", "connector"],
    surface: "settings",
    route: "connectors/:connectorId",
    level: "informational",
  },
  // No plugin runs: they couldn't start at boot, or the plugin runner kept
  // crashing and its circuit opened (src/lib/plugins/runtime.ts).
  "plugins-unavailable": {
    params: [],
    surface: "settings",
    route: "connectors",
    level: "informational",
  },
  // ───────────────────────────────────────────────────────────────────────
  // FigJam (packages/plugin-figjam): a panel asks to pair. `name` is the
  // panel's name.
  "figjam-pair-requested": {
    params: ["connectorId", "name", "board?"],
    surface: "settings",
    route: "connectors/:connectorId",
    open: "request",
    identity: ["connectorId", "name"],
    level: "informational",
  },
  // FigJam: a panel that already held a pairing reconnected. `name` is the
  // panel's name, `board` the FigJam file's.
  "figjam-panel-joined": {
    params: ["connectorId", "name", "board?"],
    surface: "settings",
    route: "connectors/:connectorId",
    identity: ["connectorId", "name"],
    level: "informational",
  },
  // FigJam: an agent (the CLI, a script, Claude Code, Codex) started a
  // session. `process` is the program the OS found behind the connection;
  // `agent` is what it calls itself, shown only beside `process`.
  "figjam-agent-joined": {
    params: ["connectorId", "process", "agent?"],
    surface: "settings",
    route: "connectors/:connectorId",
    identity: ["connectorId", "process"],
    level: "informational",
  },
  // FigJam: an agent joined and the OS couldn't say which program it is.
  "figjam-agent-unidentified": {
    params: ["connectorId"],
    surface: "settings",
    route: "connectors/:connectorId",
    level: "informational",
  },
  // Images (packages/plugin-images): Claude Code asks to make images.
  "images-approval-requested": {
    params: ["connectorId"],
    surface: "settings",
    route: "connectors/:connectorId",
    open: "request",
    level: "informational",
  },
  // Budget rules (src/lib/budget/approvals.ts). `rule` is the rule's id,
  // `label` its name; `used` and `limit` are formatted amounts.
  "rule-warning": {
    params: ["rule", "label", "used", "limit", "percent"],
    surface: "rules",
    route: "rules",
    focusParam: "rule",
    level: "informational",
  },
  "rule-limit": {
    params: ["rule", "label", "used", "limit"],
    surface: "rules",
    route: "rules",
    focusParam: "rule",
    level: "informational",
  },
  "rule-ask": {
    params: ["rule", "label", "used", "limit"],
    surface: "rules",
    route: "rules",
    focusParam: "rule",
    level: "critical",
  },
  "rule-paused": {
    params: ["rule", "label", "used", "limit", "count"],
    surface: "rules",
    route: "rules",
    focusParam: "rule",
    level: "critical",
  },
  // ── Client apps (src/apps/notices.ts, src/apps/claude-desktop/restart-
  // notice.ts). Each lands on the app's row in Integrations → Apps.
  // `appId` is the row (`AppEntry.id`), `app` the app's name.
  // Routing the person turned on couldn't be applied (a setting Maximal
  // doesn't own, an edited Maximal block, a file it can't read or write).
  "app-conflict": {
    params: ["appId", "app"],
    surface: "settings",
    route: "apps",
    focusParam: "appId",
    level: "informational",
  },
  // Another Maximal profile took the app over, so this one switched its own
  // routing off.
  "app-owned-elsewhere": {
    params: ["appId", "app"],
    surface: "settings",
    route: "apps",
    focusParam: "appId",
    level: "informational",
  },
  // Maximal rewrote Claude Desktop's gateway profile in the background (a
  // new port, key or MCP set); Desktop reads it only at launch. `app` is
  // Desktop's name as its row shows it.
  "restart-claude-desktop": {
    params: ["app"],
    surface: "settings",
    route: "apps",
    focusValue: "claude-desktop",
    level: "informational",
  },
  // ── End of client apps.
  // ── Background failures: FigJam, Modelfiles, config.json, Copilot ──
  // FigJam: a panel's pairing request expired unanswered and the panel
  // stopped asking (packages/plugin-figjam/src/controller.ts). `name` is the
  // panel's name.
  "figjam-pair-expired": {
    params: ["connectorId", "name"],
    surface: "settings",
    route: "connectors/:connectorId",
    identity: ["connectorId", "name"],
    level: "informational",
  },
  // FigJam: the bridge didn't start when the plugin did (every port taken,
  // or another failure); its page says why and has Try again.
  "figjam-bridge-failed": {
    params: ["connectorId"],
    surface: "settings",
    route: "connectors/:connectorId",
    level: "informational",
  },
  // A Modelfile isn't used: it doesn't parse or can't be read, its name
  // clashes or is a real model's id, or its FROM can't serve it
  // (src/lib/models/modelfile-status.ts). `name` is the Modelfile's name.
  "modelfile-problem": {
    params: ["name"],
    surface: "settings",
    route: "models",
    focusParam: "name",
    open: "detail",
    level: "informational",
  },
  // config.json isn't valid JSON: Maximal runs on the defaults and refuses
  // to write it (src/lib/start/run-server.ts). Opens System's Open Config.
  "config-unreadable": {
    params: [],
    surface: "settings",
    route: "diagnostics",
    focusValue: "config",
    level: "informational",
  },
  // Copilot refused a request (src/services/copilot/upstream-request.ts):
  // quota or billing (402), rate limit (429), or a server error (5xx). Each
  // opens the Account banner that shows Copilot's own message.
  "copilot-quota": {
    params: [],
    surface: "settings",
    route: "account",
    focusValue: "upstream-rejection",
    level: "informational",
  },
  "copilot-rate-limited": {
    params: [],
    surface: "settings",
    route: "account",
    focusValue: "upstream-rejection",
    level: "informational",
  },
  "copilot-server-error": {
    params: [],
    surface: "settings",
    route: "account",
    focusValue: "upstream-rejection",
    level: "informational",
  },
  // Settings → Appearance → Notifications → Send test notification.
  "notification-test": {
    params: ["testId"],
    surface: "settings",
    route: "appearance",
    focusValue: "notifications",
    identity: ["testId"],
    level: "informational",
  },
  // GitHub sign-in and the Copilot token (src/lib/auth). Each opens Settings →
  // Account, which shows the account in use and why it isn't working.
  // `account` is a GitHub login.
  // A device-code sign-in finished (auth-controller.ts); the person approved
  // it in their browser, so the confirmation comes to them.
  "signed-in": {
    params: ["account"],
    surface: "settings",
    route: "account",
    level: "none",
  },
  // A device-code sign-in ended without signing in (code expired or denied,
  // account not verified). `account` is the one still in use, if any.
  "sign-in-failed": {
    params: ["account?"],
    surface: "settings",
    route: "account",
    level: "informational",
  },
  // Copilot's token can't be minted or refreshed for a reason other than a
  // rejection (offline, GitHub 5xx); Maximal keeps retrying
  // (copilot-reachability.ts). Once per outage.
  "copilot-unreachable": {
    params: [],
    surface: "settings",
    route: "account",
    level: "informational",
  },
  // Auto-recovery (auth-recovery.ts, opt-in) moved the session to another
  // signed-in account. `previous` is the one Copilot stopped accepting.
  "account-switched": {
    params: ["account", "previous?"],
    surface: "settings",
    route: "account",
    level: "informational",
  },
} as const satisfies Record<string, NoticeCodeSpec>

export type NoticeCode = keyof typeof NOTICE_CODES

type Spec<C extends NoticeCode> = (typeof NOTICE_CODES)[C]
type ParamName<C extends NoticeCode> = Spec<C>["params"][number]
type RequiredParam<C extends NoticeCode> =
  ParamName<C> extends infer N ?
    N extends `${string}?` ?
      never
    : N
  : never
type OptionalParam<C extends NoticeCode> =
  ParamName<C> extends infer N ?
    N extends `${infer B}?` ?
      B
    : never
  : never

/** The params a notice of code `C` takes: its required ones must be given. */
export type NoticeParams<C extends NoticeCode> =
  [ParamName<C>] extends [never] ?
    // A code with no params takes none (`{}` would take anything).
    Record<string, never>
  : {
      [K in RequiredParam<C> & string]: string
    } & { [K in OptionalParam<C> & string]?: string }

// A route placeholder or focus param that isn't a required param of its code
// would leave a target unfillable: make that a compile error here.
type Placeholders<R extends string> =
  R extends `${string}:${infer P}/${infer Rest}` ? P | Placeholders<Rest>
  : R extends `${string}:${infer P}` ? P
  : never
type FocusParam<C extends NoticeCode> =
  Spec<C> extends { focusParam: infer F extends string } ? F : never
type IdentityParam<C extends NoticeCode> =
  Spec<C> extends { identity: ReadonlyArray<infer I extends string> } ? I
  : never
type MalformedCode = {
  [C in NoticeCode]: [
    Exclude<
      Placeholders<Spec<C>["route"]> | FocusParam<C> | IdentityParam<C>,
      RequiredParam<C>
    >,
  ] extends [never] ?
    never
  : C
}[NoticeCode]
const everyCodeIsWellFormed: [MalformedCode] extends [never] ? true
: MalformedCode = true
void everyCodeIsWellFormed

export function isNoticeCode(code: string): code is NoticeCode {
  return Object.hasOwn(NOTICE_CODES, code)
}

function specOf(code: NoticeCode): NoticeCodeSpec {
  return NOTICE_CODES[code]
}

/**
 * Where a notice of `code` with `params` takes the person: the code's route
 * with its `:name`s filled from the params, the focus param's value (or the
 * fixed focus) as the item, and the code's `open`. Null when a param a
 * placeholder needs is missing or can't be a path segment, which the types
 * rule out for `notifyUser`'s callers.
 */
export function noticeTargetFor<C extends NoticeCode>(
  code: C,
  params: NoticeParams<C>,
): NoticeTarget | null {
  return deriveTarget(specOf(code), params)
}

/** `noticeTargetFor` for a spec and params known only at run time (a
 *  plugin's notice). */
export function deriveTarget(
  spec: NoticeCodeSpec,
  params: Readonly<Record<string, string | undefined>>,
): NoticeTarget | null {
  const segments: Array<string> = []
  for (const part of spec.route.split("/")) {
    if (!part.startsWith(":")) {
      segments.push(part)
      continue
    }
    const value = params[part.slice(1)]
    if (value === undefined || value === "" || /[/?#\s]/.test(value))
      return null
    segments.push(value)
  }
  const focus =
    spec.focusParam === undefined ? spec.focusValue : params[spec.focusParam]
  if (spec.focusParam !== undefined && (focus === undefined || focus === "")) {
    return null
  }
  return {
    surface: spec.surface,
    path: segments.join("/"),
    ...(focus === undefined ? {} : { focus }),
    ...(spec.open === undefined ? {} : { open: spec.open }),
  }
}

/** The params that tell two conditions of `spec` apart (`identity`, else the
 *  route's params and the focus param). */
export function identityParams(spec: NoticeCodeSpec): ReadonlyArray<string> {
  if (spec.identity) return spec.identity
  const fromRoute = spec.route
    .split("/")
    .filter((part) => part.startsWith(":"))
    .map((part) => part.slice(1))
  return spec.focusParam === undefined ?
      fromRoute
    : [...fromRoute, spec.focusParam]
}
