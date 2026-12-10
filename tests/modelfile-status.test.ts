import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"

import type { Model } from "~/services/copilot/get-models"

import {
  __resetRefusedSettingsForTests,
  recordRefusedSettings,
} from "~/lib/models/modelfile-apply"
import {
  __setContextLookupForTests,
  lookUpContextWindows,
} from "~/lib/models/modelfile-context"
import {
  __resetModelfileStatusesForTests,
  currentModelfileStatuses,
  modelfileStatuses,
  reportModelfileStatuses,
} from "~/lib/models/modelfile-status"
import {
  __setModelfileRegistryForTests,
  type ModelfileFile,
  modelfileSet,
} from "~/lib/models/modelfiles"
import { __resetNotifyUserForTests } from "~/lib/notify/notify-user"
import { takePluginNotices } from "~/lib/plugins/notices"
import { setModels, state } from "~/lib/runtime-state/state"

function model(id: string, type = "chat", window = 200_000): Model {
  return {
    capabilities: {
      family: id,
      limits: { max_context_window_tokens: window },
      object: "model_capabilities",
      supports: {},
      tokenizer: "o200k_base",
      type,
    },
    id,
    model_picker_enabled: true,
    name: id,
    object: "model",
    preview: false,
    supported_endpoints: ["/v1/messages"],
    vendor: "test",
    version: "1",
  }
}

function ok(
  name: string,
  from: string,
  extra: { contextWindow?: number; file?: string } = {},
): ModelfileFile {
  const file = extra.file ?? `/m/${name}.Modelfile`
  return {
    file,
    name,
    result: {
      ok: true,
      modelfile: {
        name,
        from,
        file,
        ...(extra.contextWindow ? { contextWindow: extra.contextWindow } : {}),
      },
    },
  }
}

function aliased(name: string): ModelfileFile {
  const entry = ok(name, "claude-opus-5.5")
  if (entry.result.ok) entry.result.modelfile.aliases = ["claude-opus-5.5"]
  return entry
}

const CATALOG = [model("claude-opus-5.5"), model("text-embed", "embeddings")]

let warn: ReturnType<typeof spyOn<typeof consola, "warn">>
let info: ReturnType<typeof spyOn<typeof consola, "info">>
const originalModels = state.models
const originalShellKey = state.shellApiKey

beforeEach(() => {
  // The preload restores the spies.
  const silent = Object.assign(() => {}, { raw: () => {} })
  warn = spyOn(consola, "warn").mockImplementation(silent)
  info = spyOn(consola, "info").mockImplementation(silent)
  __resetModelfileStatusesForTests()
  // A shell takes notices, so they are queued rather than logged.
  state.shellApiKey = "modelfile-status-shell"
  __resetNotifyUserForTests()
  takePluginNotices()
})

afterEach(() => {
  state.shellApiKey = originalShellKey
  takePluginNotices()
  __resetRefusedSettingsForTests()
  __setContextLookupForTests(undefined)
  __resetModelfileStatusesForTests()
  __setModelfileRegistryForTests(undefined)
  state.models = originalModels
})

describe("modelfileStatuses", () => {
  test("a file whose FROM serves it is active", () => {
    expect(
      modelfileStatuses(modelfileSet([ok("opus", "claude-opus-5.5")]), CATALOG),
    ).toEqual([
      {
        file: "/m/opus.Modelfile",
        name: "opus",
        state: "active",
        from: "claude-opus-5.5",
        policy: "warn",
      },
    ])
  })

  test("a file that doesn't parse is invalid, with its line", () => {
    const set = modelfileSet([
      {
        file: "/m/bad.Modelfile",
        name: "bad",
        result: {
          ok: false,
          line: 2,
          message: "BANANA isn't a Modelfile instruction",
        },
      },
    ])
    expect(modelfileStatuses(set, CATALOG)).toEqual([
      {
        file: "/m/bad.Modelfile",
        name: "bad",
        state: "invalid",
        reason: "line 2: BANANA isn't a Modelfile instruction",
      },
    ])
  })

  test("both files claiming one name are in conflict, each naming the other", () => {
    const set = modelfileSet([
      ok("opus", "claude-opus-5.5", { file: "/m/opus.Modelfile" }),
      ok("opus", "claude-opus-5.5", { file: "/m/opus.modelfile" }),
    ])
    const statuses = modelfileStatuses(set, CATALOG)
    expect(statuses.map((status) => status.state)).toEqual([
      "conflict",
      "conflict",
    ])
    expect(statuses[0]?.reason).toBe(
      '"opus" is also claimed by opus.modelfile; none of them is used until only one claims it',
    )
    expect(statuses[1]?.reason).toContain("opus.Modelfile")
  })

  test("files that share an alias are in conflict, naming the alias", () => {
    const statuses = modelfileStatuses(
      modelfileSet([aliased("a"), aliased("b")]),
      CATALOG,
    )
    expect(statuses.map((status) => status.state)).toEqual([
      "conflict",
      "conflict",
    ])
    expect(statuses[0]?.reason).toBe(
      '"claude-opus-5.5" is also claimed by b.Modelfile; none of them is used until only one claims it',
    )
  })

  test("a file named like a real model is in conflict", () => {
    expect(
      modelfileStatuses(
        modelfileSet([ok("claude-opus-5.5", "claude-opus-5.5")]),
        CATALOG,
      )[0],
    ).toMatchObject({
      state: "conflict",
      reason: `"claude-opus-5.5" is the id of a real model, which a file name can't replace; rename the file and use ALIAS to stand in for it`,
    })
  })

  test.each([
    [
      "missing FROM",
      ok("ghost", "no-such"),
      `FROM "no-such" isn't in the model catalog`,
    ],
    [
      "non-chat FROM",
      ok("embed", "text-embed"),
      `FROM "text-embed" isn't a chat model`,
    ],
    [
      "num_ctx too large",
      ok("big", "claude-opus-5.5", { contextWindow: 1_000_000 }),
      `num_ctx 1000000 is larger than the 200000-token context window FROM "claude-opus-5.5" has`,
    ],
  ])("a %s is unavailable, with the reason", (_label, entry, reason) => {
    expect(modelfileStatuses(modelfileSet([entry]), CATALOG)[0]).toMatchObject({
      state: "unavailable",
      reason,
    })
  })

  test("before the catalog loads a file is unavailable, but not reported", () => {
    const statuses = modelfileStatuses(
      modelfileSet([ok("opus", "claude-opus-5.5")]),
      [],
    )
    expect(statuses[0]?.state).toBe("unavailable")
    reportModelfileStatuses(statuses)
    expect(warn).not.toHaveBeenCalled()
  })
})

describe("reportModelfileStatuses", () => {
  const ghost = modelfileSet([ok("ghost", "claude-opus-5.5")])

  test("logs a change of status once, not every look", () => {
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe(
      `Modelfile /m/ghost.Modelfile: FROM "claude-opus-5.5" isn't in the model catalog.`,
    )
  })

  test("says when a file is usable again, and warns again when it breaks again", () => {
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    reportModelfileStatuses(modelfileStatuses(ghost, CATALOG))
    expect(info).toHaveBeenCalledWith(
      "Modelfile /m/ghost.Modelfile is usable again.",
    )
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    expect(warn).toHaveBeenCalledTimes(2)
  })

  test("doesn't log a file that is active when first seen", () => {
    reportModelfileStatuses(modelfileStatuses(ghost, CATALOG))
    expect(warn).not.toHaveBeenCalled()
    expect(info).not.toHaveBeenCalled()
  })

  test("warns about settings off unless on_unsupported is drop", () => {
    const active = {
      file: "/m/a.Modelfile",
      name: "a",
      state: "active" as const,
      warnings: [
        "top_k is off (this route has no such field for the model) on /responses",
      ],
    }
    reportModelfileStatuses([{ ...active, policy: "drop" }])
    expect(warn).not.toHaveBeenCalled()
    reportModelfileStatuses([
      { ...active, file: "/m/b.Modelfile", policy: "warn" },
    ])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[0]).toBe(
      "Modelfile /m/b.Modelfile has settings off: top_k is off (this route has no such field for the model) on /responses.",
    )
  })

  test("a change of warnings on an active file isn't called usable again", () => {
    const active = {
      file: "/m/a.Modelfile",
      name: "a",
      state: "active" as const,
      policy: "warn" as const,
    }
    reportModelfileStatuses([{ ...active, warnings: ["one"] }])
    reportModelfileStatuses([{ ...active, warnings: ["two"] }])
    expect(info).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(2)
  })

  test("a deleted file that comes back broken is warned about again", () => {
    const broken = modelfileStatuses(
      modelfileSet([
        {
          file: "/m/x.Modelfile",
          name: "x",
          result: { ok: false, line: 1, message: "oops" },
        },
      ]),
      CATALOG,
    )
    reportModelfileStatuses(broken)
    reportModelfileStatuses([])
    reportModelfileStatuses(broken)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  test("tells the person once per problem, landing on the Modelfile's row", () => {
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    const notices = takePluginNotices()
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      code: "modelfile-problem",
      params: { name: "ghost" },
      message: `The Modelfile "ghost" isn't being used: FROM "claude-opus-5.5" isn't in the model catalog.`,
      target: {
        surface: "settings",
        path: "models",
        focus: "ghost",
        open: "detail",
      },
    })
    // Usable again: nothing to say. Broken again: told again.
    reportModelfileStatuses(modelfileStatuses(ghost, CATALOG))
    expect(takePluginNotices()).toEqual([])
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    expect(takePluginNotices()).toHaveLength(1)
  })

  test("warns again when the reason changes", () => {
    reportModelfileStatuses(modelfileStatuses(ghost, [model("other")]))
    reportModelfileStatuses(
      modelfileStatuses(ghost, [model("claude-opus-5.5", "embeddings")]),
    )
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[1]?.[0]).toContain("isn't a chat model")
  })
})

describe("currentModelfileStatuses", () => {
  test("re-checks when Copilot's catalog is replaced, without a request", () => {
    __setModelfileRegistryForTests({ current: () => ghostSet })
    setModels({ object: "list", data: [model("other")] })
    expect(currentModelfileStatuses()[0]?.state).toBe("unavailable")
    expect(warn).toHaveBeenCalledTimes(1)

    setModels({ object: "list", data: CATALOG })
    expect(info).toHaveBeenCalledWith(
      "Modelfile /m/ghost.Modelfile is usable again.",
    )
  })
})

const ghostSet = modelfileSet([ok("ghost", "claude-opus-5.5")])

describe("currentModelfileStatuses re-checks", () => {
  test("when a provider teaches a context window", async () => {
    const blank = model("claude-blank")
    blank.capabilities.limits = {}
    const set = modelfileSet([
      ok("big", "claude-blank", { contextWindow: 1_000_000 }),
    ])
    __setModelfileRegistryForTests({ current: () => set })
    setModels({ object: "list", data: [blank] })
    expect(currentModelfileStatuses()[0]?.state).toBe("unavailable")

    __setContextLookupForTests({
      refreshCatalog: () => Promise.resolve(),
      anthropicWindow: () => Promise.resolve(1_000_000),
    })
    await lookUpContextWindows(() => ["claude-blank"])

    expect(currentModelfileStatuses()[0]?.state).toBe("active")
    expect(info).toHaveBeenCalledWith(
      "Modelfile /m/big.Modelfile is usable again.",
    )
  })

  test("when a refusal is learned", () => {
    const entry = ok("hot", "claude-opus-5.5")
    if (entry.result.ok) entry.result.modelfile.options = { temperature: 1 }
    const set = modelfileSet([entry])
    __setModelfileRegistryForTests({ current: () => set })
    setModels({ object: "list", data: CATALOG })
    expect(currentModelfileStatuses()[0]?.warnings).toBeUndefined()

    recordRefusedSettings("claude-opus-5.5", ["temperature"])

    expect(currentModelfileStatuses()[0]?.warnings).toEqual([
      "temperature is off (claude-opus-5.5 refused it) on /v1/messages",
    ])
  })
})
