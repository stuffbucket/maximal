/**
 * `notifyUser` (src/lib/notify/notify-user.ts): dedupe and cooldown, the
 * bounded queue, what happens without a shell, malformed targets, the wire
 * shape the shell takes, and the target hash the shell and the page share.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"

import {
  NoticeTarget,
  ShellNotice,
  ShellNoticesResponse,
} from "~/lib/config/settings-types"
import { noticeTargetFor } from "~/lib/notify/codes"
import {
  DEFAULT_COOLDOWN_MS,
  __resetNotifyUserForTests,
  dedupeKeyFor,
  notifyFromPlugin,
  notifyUser,
  resolveNotice,
} from "~/lib/notify/notify-user"
import { parseTargetHash, targetHash } from "~/lib/notify/target"
import { __resetOsNotificationsForTests } from "~/lib/os-notifications"
import { MAX_QUEUED_NOTICES, takePluginNotices } from "~/lib/plugins/notices"
import { state } from "~/lib/runtime-state/state"
import { noticesRoutes } from "~/routes/settings/notices"

let now = 1_000_000
const quiet = Object.assign(() => {}, { raw: () => {} })

function ok(target: unknown): boolean {
  return NoticeTarget.safeParse(target).success
}
const originalShellKey = state.shellApiKey

type RuleLimitOptions = Extract<
  Parameters<typeof notifyUser>[0],
  { code: "rule-limit" }
>

function rule(id: string, extra: Partial<RuleLimitOptions> = {}) {
  return notifyUser({
    code: "rule-limit",
    message: `Rule "${id}" reached its limit.`,
    params: { rule: id, label: id, used: "$4", limit: "$4" },
    ...extra,
  })
}

/** Never called: the check is the compile error. */
function notifyWithStrayParam() {
  // @ts-expect-error plugins-unavailable has no params (`{}` would take any).
  return notifyUser({
    code: "plugins-unavailable",
    message: "m",
    params: { connectorId: "figjam" },
  })
}

beforeEach(() => {
  now = 1_000_000
  __resetNotifyUserForTests(() => now)
  __resetOsNotificationsForTests()
  takePluginNotices()
  state.shellApiKey = "notify-user-shell"
})

afterEach(() => {
  state.shellApiKey = originalShellKey
  __resetNotifyUserForTests()
  __resetOsNotificationsForTests()
  takePluginNotices()
})

describe("dedupe and cooldown", () => {
  test("the same key within the cooldown is dropped, every poll included", () => {
    expect(rule("daily")).toBe("queued")
    for (let poll = 1; poll <= 100; poll++) {
      now += 5_000
      expect(rule("daily")).toBe("deduped")
    }
    expect(takePluginNotices()).toHaveLength(1)
  })

  test("after the cooldown the condition notifies again", () => {
    expect(rule("daily")).toBe("queued")
    now += DEFAULT_COOLDOWN_MS - 1
    expect(rule("daily")).toBe("deduped")
    now += 1
    expect(rule("daily")).toBe("queued")
    expect(takePluginNotices()).toHaveLength(2)
  })

  test("a resolved condition that comes back notifies at once", () => {
    expect(rule("daily")).toBe("queued")
    expect(rule("daily")).toBe("deduped")
    resolveNotice("rule-limit", {
      rule: "daily",
      label: "other words",
      used: "$5",
      limit: "$4",
    })
    expect(rule("daily")).toBe("queued")
    // An explicit key is resolved by the key.
    expect(rule("daily", { dedupeKey: "custom" })).toBe("queued")
    expect(rule("daily", { dedupeKey: "custom" })).toBe("deduped")
    resolveNotice("custom")
    expect(rule("daily", { dedupeKey: "custom" })).toBe("queued")
  })

  test("the default key is the code and its identifying params", () => {
    expect(
      dedupeKeyFor("rule-limit", {
        rule: "daily",
        label: "D",
        used: "$1",
        limit: "$4",
      }),
    ).toBe("rule-limit:daily")
    expect(
      dedupeKeyFor("connected", {
        connectorId: "workiq",
        connector: "Work IQ",
      }),
    ).toBe("connected:workiq")
    expect(
      dedupeKeyFor("figjam-pair-requested", {
        connectorId: "figjam",
        name: "Board A",
      }),
    ).toBe("figjam-pair-requested:figjam:Board A")
    // Changing figures don't make a new condition.
    expect(rule("daily")).toBe("queued")
    expect(
      notifyUser({
        code: "rule-limit",
        message: "m",
        params: { rule: "daily", label: "Daily", used: "$9", limit: "$4" },
      }),
    ).toBe("deduped")
  })

  test("Infinity holds until resolved", () => {
    expect(rule("daily", { cooldownMs: Infinity })).toBe("queued")
    now += 365 * 24 * 3_600_000
    expect(rule("daily", { cooldownMs: Infinity })).toBe("deduped")
  })

  test("different keys don't hold each other back", () => {
    expect(rule("daily")).toBe("queued")
    expect(rule("weekly")).toBe("queued")
    expect(takePluginNotices().map((n) => n.target.focus)).toEqual([
      "daily",
      "weekly",
    ])
  })

  test("the code is part of the key", () => {
    expect(rule("daily")).toBe("queued")
    expect(
      notifyUser({
        code: "rule-ask",
        message: "m",
        params: { rule: "daily", label: "Daily", used: "$4", limit: "$4" },
      }),
    ).toBe("queued")
  })
})

describe("the queue", () => {
  test("is bounded: the oldest are dropped, with a warning", () => {
    const warn = spyOn(consola, "warn").mockImplementation(quiet)
    try {
      for (let i = 0; i < MAX_QUEUED_NOTICES + 5; i++) rule(`r${i}`)
      const queued = takePluginNotices()
      expect(queued).toHaveLength(MAX_QUEUED_NOTICES)
      expect(queued[0].target.focus).toBe("r5")
      expect(warn).toHaveBeenCalledTimes(5)
    } finally {
      warn.mockRestore()
    }
  })
})

describe("without a shell", () => {
  test("a headless sidecar logs the message at warn level and queues nothing", () => {
    state.shellApiKey = undefined
    const warn = spyOn(consola, "warn").mockImplementation(quiet)
    try {
      expect(rule("daily")).toBe("logged")
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0][0])).toContain(
        'Rule "daily" reached its limit.',
      )
      // The log is deduped like a notification.
      expect(rule("daily")).toBe("deduped")
      expect(warn).toHaveBeenCalledTimes(1)
      expect(takePluginNotices()).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  test("a caller that logs the condition itself isn't logged twice", () => {
    state.shellApiKey = undefined
    const warn = spyOn(consola, "warn").mockImplementation(quiet)
    try {
      expect(rule("daily", { alreadyLogged: true })).toBe("logged")
      expect(warn).not.toHaveBeenCalled()
      expect(takePluginNotices()).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  test("a shell that takes notices counts, even if it didn't start the sidecar", async () => {
    state.shellApiKey = undefined
    await noticesRoutes.request("/plugins", { method: "POST" })
    expect(rule("daily")).toBe("queued")
  })
})

describe("targets", () => {
  test("each code's destination comes from its params", () => {
    expect(
      noticeTargetFor("rule-ask", {
        rule: "daily",
        label: "D",
        used: "$4",
        limit: "$4",
      }),
    ).toEqual({ surface: "rules", path: "rules", focus: "daily" })
    expect(
      noticeTargetFor("figjam-pair-requested", {
        connectorId: "figjam",
        name: "Board A",
      }),
    ).toEqual({
      surface: "settings",
      path: "connectors/figjam",
      open: "request",
    })
    expect(
      noticeTargetFor("connected", {
        connectorId: "workiq",
        connector: "Work IQ",
      }),
    ).toEqual({
      surface: "settings",
      path: "connectors/workiq",
    })
    expect(noticeTargetFor("notification-test", { testId: "t1" })).toEqual({
      surface: "settings",
      path: "appearance",
      focus: "notifications",
    })
    rule("daily")
    expect(takePluginNotices()[0].target).toEqual({
      surface: "rules",
      path: "rules",
      focus: "daily",
    })
  })

  test("a missing param is a compile error, not a wrong destination", () => {
    const error = spyOn(consola, "error").mockImplementation(quiet)
    try {
      // The error lands on the whole argument: with codes whose params are
      // all optional in the union, TypeScript can't pin it on `params`.
      expect(
        // @ts-expect-error connectorId is required: it names the page.
        notifyUser({
          code: "connected",
          message: "m",
          params: { connector: "Work IQ" },
        }),
      ).toBe("invalid")
      expect(
        // @ts-expect-error rule is required: it names the row.
        notifyUser({
          code: "rule-limit",
          message: "m",
          params: { label: "D", used: "$4", limit: "$4" },
        }),
      ).toBe("invalid")
      expect(takePluginNotices()).toEqual([])
    } finally {
      error.mockRestore()
    }
  })

  test("a code with no params takes none", () => {
    expect(notifyWithStrayParam).toBeFunction()
  })

  test("a param that can't be a path segment is refused", () => {
    const error = spyOn(consola, "error").mockImplementation(quiet)
    try {
      expect(
        notifyUser({
          code: "connected",
          message: "m",
          params: { connectorId: "a/b", connector: "X" },
        }),
      ).toBe("invalid")
      expect(error).toHaveBeenCalledTimes(1)
    } finally {
      error.mockRestore()
    }
  })

  test("the level defaults to the code's", () => {
    notifyUser({
      code: "rule-ask",
      message: "m",
      params: { rule: "daily", label: "Daily", used: "$4", limit: "$4" },
    })
    rule("weekly", { level: "none" })
    expect(takePluginNotices().map((n) => n.level)).toEqual([
      "critical",
      "none",
    ])
  })

  test("the hash: segments and focus escaped like encodeURIComponent", () => {
    // The same cases as notifications.rs → a_target_becomes_the_hash_the_page_routes_on.
    expect(
      targetHash({
        surface: "settings",
        path: "connectors/figjam",
        open: "request",
      }),
    ).toBe("connectors/figjam?open=request")
    expect(
      targetHash({ surface: "rules", path: "rules", focus: "daily cap/€" }),
    ).toBe("rules?focus=daily%20cap%2F%E2%82%AC")
    expect(
      targetHash({
        surface: "settings",
        path: "models",
        focus: "my-model:v1",
        open: "detail",
      }),
    ).toBe("models?focus=my-model%3Av1&open=detail")
    expect(
      targetHash({
        surface: "settings",
        path: "appearance",
        focus: "notifications",
      }),
    ).toBe("appearance?focus=notifications")
  })

  test("a hash reads back as the target", () => {
    expect(parseTargetHash("#rules?focus=daily%20cap%2F%E2%82%AC")).toEqual({
      segments: ["rules"],
      focus: "daily cap/€",
      open: null,
    })
    expect(parseTargetHash("#connectors/figjam?open=request&x=1")).toEqual({
      segments: ["connectors", "figjam"],
      focus: null,
      open: "request",
    })
    expect(parseTargetHash("#models?open=everything&focus=%E0")).toEqual({
      segments: ["models"],
      focus: null,
      open: null,
    })
  })
})

describe("the wire shape", () => {
  test("what the shell takes parses as ShellNoticesResponse", async () => {
    rule("daily")
    const res = await noticesRoutes.request("/plugins", { method: "POST" })
    const body = ShellNoticesResponse.parse(await res.json())
    expect(body.notices).toEqual([
      {
        plugin: "maximal",
        name: "Maximal",
        code: "rule-limit",
        message: 'Rule "daily" reached its limit.',
        params: { rule: "daily", label: "daily", used: "$4", limit: "$4" },
        level: "informational",
        target: { surface: "rules", path: "rules", focus: "daily" },
      },
    ])
  })

  test("the schema refuses a notice without a level or a target", () => {
    const base = { plugin: "p", name: "P", code: "c", message: "m", params: {} }
    expect(ShellNotice.safeParse(base).success).toBe(false)
    expect(
      ShellNotice.safeParse({ ...base, level: "informational" }).success,
    ).toBe(false)
    expect(
      ShellNotice.safeParse({
        ...base,
        level: "loud",
        target: { surface: "settings", path: "account" },
      }).success,
    ).toBe(false)
    expect(
      ShellNotice.safeParse({
        ...base,
        level: "none",
        target: { surface: "settings", path: "account" },
      }).success,
    ).toBe(true)
  })

  test("the target schema refuses malformed paths and stray fields", () => {
    expect(
      ok({ surface: "settings", path: "connectors/figjam", open: "request" }),
    ).toBe(true)
    expect(ok({ surface: "settings", path: "connectors//figjam" })).toBe(false)
    expect(ok({ surface: "settings", path: "connectors/a b" })).toBe(false)
    expect(ok({ surface: "settings", path: "account?focus=x" })).toBe(false)
    expect(ok({ surface: "dashboard", path: "account" })).toBe(false)
    expect(ok({ surface: "settings", path: "account", extra: 1 })).toBe(false)
    expect(
      ok({ surface: "settings", path: "account", open: "everything" }),
    ).toBe(false)
  })
})

describe("plugin notices", () => {
  test("open the plugin's page, and what a registered code opens there", () => {
    notifyFromPlugin(
      {
        type: "notice",
        pluginId: "figjam",
        notice: {
          code: "figjam-pair-requested",
          message: "m",
          params: { name: "Board A" },
        },
      },
      "FigJam",
    )
    notifyFromPlugin(
      {
        type: "notice",
        pluginId: "acme",
        notice: { code: "acme-thing", message: "m" },
      },
      "Acme",
    )
    const [pair, other] = takePluginNotices()
    expect(pair.target).toEqual({
      surface: "settings",
      path: "connectors/figjam",
      open: "request",
    })
    expect(pair.level).toBe("informational")
    expect(pair.params).toEqual({
      connector: "FigJam",
      name: "Board A",
      connectorId: "figjam",
    })
    expect(other.target).toEqual({
      surface: "settings",
      path: "connectors/acme",
    })
  })

  test("a burst of the same notice is one notification", () => {
    const event = {
      type: "notice" as const,
      pluginId: "acme",
      notice: { code: "acme-thing", message: "m" },
    }
    expect(notifyFromPlugin(event, "Acme")).toBe("queued")
    expect(notifyFromPlugin(event, "Acme")).toBe("deduped")
    now += 60_000
    expect(notifyFromPlugin(event, "Acme")).toBe("queued")
  })
})
