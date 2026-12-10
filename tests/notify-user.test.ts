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
import {
  DEFAULT_COOLDOWN_MS,
  __resetNotifyUserForTests,
  notifyFromPlugin,
  notifyUser,
  resolveNotice,
} from "~/lib/notify/notify-user"
import { noticeTargets, parseTargetHash, targetHash } from "~/lib/notify/target"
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

function rule(
  id: string,
  extra: Partial<Parameters<typeof notifyUser>[0]> = {},
) {
  return notifyUser({
    code: "rule-limit",
    message: `Rule "${id}" reached its limit.`,
    params: { rule: id, label: id, used: "$4", limit: "$4" },
    target: noticeTargets.rule(id),
    ...extra,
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
    expect(rule("daily", { dedupeKey: "rule:daily" })).toBe("queued")
    expect(rule("daily", { dedupeKey: "rule:daily" })).toBe("deduped")
    resolveNotice("rule:daily")
    expect(rule("daily", { dedupeKey: "rule:daily" })).toBe("queued")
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

  test("the default key is the source, the code and the target", () => {
    expect(rule("daily")).toBe("queued")
    expect(rule("daily", { source: { id: "other", name: "Other" } })).toBe(
      "queued",
    )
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

  test("a shell that takes notices counts, even if it didn't start the sidecar", async () => {
    state.shellApiKey = undefined
    await noticesRoutes.request("/plugins", { method: "POST" })
    expect(rule("daily")).toBe("queued")
  })
})

describe("targets", () => {
  test("a target that doesn't fit the code's route is refused", () => {
    const error = spyOn(consola, "error").mockImplementation(quiet)
    try {
      // rule-limit needs `rules` with a focus.
      expect(rule("daily", { target: noticeTargets.settings("account") })).toBe(
        "invalid",
      )
      expect(
        rule("daily", { target: { surface: "rules", path: "rules" } }),
      ).toBe("invalid")
      // A surface that doesn't own the path.
      expect(
        rule("daily", {
          target: { surface: "settings", path: "rules", focus: "daily" },
        }),
      ).toBe("invalid")
      expect(takePluginNotices()).toEqual([])
      expect(error).toHaveBeenCalledTimes(3)
    } finally {
      error.mockRestore()
    }
  })

  test("the level defaults to the code's", () => {
    notifyUser({
      code: "rule-ask",
      message: "m",
      params: { rule: "daily", label: "Daily", used: "$4", limit: "$4" },
      target: noticeTargets.rule("daily"),
    })
    rule("daily", { level: "none" })
    expect(takePluginNotices().map((n) => n.level)).toEqual([
      "critical",
      "none",
    ])
  })

  test("the hash: segments and focus escaped like encodeURIComponent", () => {
    // The same cases as notifications.rs → a_target_becomes_the_hash_the_page_routes_on.
    expect(targetHash(noticeTargets.connector("figjam", "request"))).toBe(
      "connectors/figjam?open=request",
    )
    expect(targetHash(noticeTargets.rule("daily cap/€"))).toBe(
      "rules?focus=daily%20cap%2F%E2%82%AC",
    )
    expect(targetHash(noticeTargets.modelfile("my-model:v1"))).toBe(
      "models?focus=my-model%3Av1&open=detail",
    )
    expect(
      targetHash(noticeTargets.settings("appearance", "notifications")),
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
    expect(pair.params).toEqual({ connector: "FigJam", name: "Board A" })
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
