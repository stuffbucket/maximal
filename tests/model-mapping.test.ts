import { describe, expect, it, spyOn } from "bun:test"
import consola from "consola"

import type { ModelMappingRule } from "~/lib/config/config"
import type { Model } from "~/services/copilot/get-models"

import { resolveAnthropicModelAlias } from "~/lib/models/anthropic-model-aliases"
import {
  modelMappingErrorBody,
  resolveModelMapping,
} from "~/lib/models/model-mapping"
import {
  type Modelfile,
  type ModelfileFile,
  type ModelfileSet,
  modelfileSet,
} from "~/lib/models/modelfiles"

function makeModel(
  id: string,
  options: {
    enabled?: boolean
    endpoints?: Array<string>
    type?: string
  } = {},
): Model {
  return {
    id,
    name: id,
    version: id,
    vendor: "test",
    object: "model",
    preview: false,
    model_picker_enabled: options.enabled ?? true,
    supported_endpoints: options.endpoints ?? ["/responses"],
    capabilities: {
      family: id,
      limits: {},
      object: "model_capabilities",
      supports: {},
      tokenizer: "o200k_base",
      type: options.type ?? "chat",
    },
  }
}

const models = [makeModel("gpt-5.6-luna"), makeModel("gpt-6-astra")]

function rule(
  type: "exact" | "glob" | "regex",
  value: string,
  target: string,
): ModelMappingRule {
  return { match: { type, value }, target }
}

describe("resolveModelMapping", () => {
  it.each([
    ["exact", "codex-auto-review", "codex-auto-review"],
    ["glob", "codex-*-review", "codex-auto-review"],
    ["regex", String.raw`^codex-[a-z]+-review$`, "codex-auto-review"],
  ] as const)("resolves a full-string %s match", (type, value, requested) => {
    expect(
      resolveModelMapping({
        requestedModel: requested,
        rules: [rule(type, value, "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toEqual({
      status: "resolved",
      requestedModel: requested,
      resolvedModel: "gpt-5.6-luna",
      model: models[0],
    })
  })

  it("requires glob and regex rules to match the complete ID", () => {
    expect(
      resolveModelMapping({
        requestedModel: "prefix-codex-auto-review-suffix",
        rules: [
          rule("glob", "codex-*-review", "gpt-5.6-luna"),
          rule("regex", "codex-auto-review", "gpt-5.6-luna"),
        ],
        models,
        endpoint: "/responses",
      }),
    ).toEqual({
      status: "unmatched",
      requestedModel: "prefix-codex-auto-review-suffix",
      resolvedModel: "prefix-codex-auto-review-suffix",
    })
  })

  it("treats glob question marks as one Unicode code point", () => {
    expect(
      resolveModelMapping({
        requestedModel: "review-🚀",
        rules: [rule("glob", "review-?", "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "resolved", resolvedModel: "gpt-5.6-luna" })
    expect(
      resolveModelMapping({
        requestedModel: "review-ab",
        rules: [rule("glob", "review-?", "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "unmatched" })
  })

  it("treats regex metacharacters in glob rules literally", () => {
    expect(
      resolveModelMapping({
        requestedModel: "review.+(final)",
        rules: [rule("glob", "review.+(final)", "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "resolved" })
    expect(
      resolveModelMapping({
        requestedModel: "reviewZZfinal",
        rules: [rule("glob", "review.+(final)", "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "unmatched" })
  })

  it("matches exact rules case-sensitively and treats glob syntax literally", () => {
    expect(
      resolveModelMapping({
        requestedModel: "Alias",
        rules: [rule("exact", "alias", "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "unmatched" })
    expect(
      resolveModelMapping({
        requestedModel: "alias-value",
        rules: [rule("exact", "alias-*", "gpt-5.6-luna")],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "unmatched" })
  })

  it("uses only the first matching rule", () => {
    expect(
      resolveModelMapping({
        requestedModel: "codex-auto-review",
        rules: [
          rule("glob", "codex-*", "gpt-6-astra"),
          rule("exact", "codex-auto-review", "gpt-5.6-luna"),
        ],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "resolved", resolvedModel: "gpt-6-astra" })
  })

  it("does not recursively remap a target", () => {
    expect(
      resolveModelMapping({
        requestedModel: "codex-auto-review",
        rules: [
          rule("exact", "codex-auto-review", "gpt-5.6-luna"),
          rule("exact", "gpt-5.6-luna", "gpt-6-astra"),
        ],
        models,
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "resolved", resolvedModel: "gpt-5.6-luna" })
  })

  it("returns a structured local error for an unavailable mapped target", () => {
    const result = resolveModelMapping({
      requestedModel: "review-alias",
      rules: [rule("exact", "review-alias", "missing-model")],
      models,
      endpoint: "/responses",
    })
    if (result.status !== "invalid-target") {
      throw new Error(`expected invalid target, got ${result.status}`)
    }

    expect(modelMappingErrorBody(result)).toEqual({
      error: {
        message:
          'Model mapping for "review-alias" targets unavailable model "missing-model".',
        type: "invalid_request_error",
      },
    })
  })

  it("rejects targets without endpoint metadata for fixed-wire ingress", () => {
    const target = makeModel("metadata-missing")
    delete target.supported_endpoints

    expect(
      resolveModelMapping({
        requestedModel: "alias",
        rules: [rule("exact", "alias", "metadata-missing")],
        models: [target],
        endpoint: "/responses",
      }),
    ).toEqual({
      status: "invalid-target",
      reason: "unsupported-endpoint",
      requestedModel: "alias",
      resolvedModel: "metadata-missing",
    })
  })

  it("allows endpoint-independent lookup for token counting", () => {
    const target = makeModel("chat-only", { endpoints: ["/chat/completions"] })
    expect(
      resolveModelMapping({
        requestedModel: "alias",
        rules: [rule("exact", "alias", "chat-only")],
        models: [target],
        endpoint: null,
      }),
    ).toEqual({
      status: "resolved",
      requestedModel: "alias",
      resolvedModel: "chat-only",
      model: target,
    })
  })
})

describe("resolveModelMapping target types", () => {
  it.each([
    ["missing", [rule("exact", "alias", "missing")], models],
    [
      "not-chat",
      [rule("exact", "alias", "image")],
      [
        ...models,
        makeModel("image", {
          enabled: false,
          endpoints: ["/responses"],
          type: "image",
        }),
      ],
    ],
    [
      "unsupported-endpoint",
      [rule("exact", "alias", "chat-only")],
      [...models, makeModel("chat-only", { endpoints: ["/chat/completions"] })],
    ],
  ] as const)("rejects a matched %s target", (reason, rules, liveModels) => {
    expect(
      resolveModelMapping({
        requestedModel: "alias",
        rules: [...rules],
        models: [...liveModels],
        endpoint: "/responses",
      }),
    ).toEqual({
      status: "invalid-target",
      reason,
      requestedModel: "alias",
      resolvedModel: rules[0].target,
    })
  })

  it("resolves a target hidden from Copilot's picker", () => {
    expect(
      resolveModelMapping({
        requestedModel: "alias",
        rules: [rule("exact", "alias", "gpt-5.4-nano")],
        models: [...models, makeModel("gpt-5.4-nano", { enabled: false })],
        endpoint: "/responses",
      }),
    ).toMatchObject({ status: "resolved", resolvedModel: "gpt-5.4-nano" })
  })

  it.each(["embeddings", "image", "decisions"])(
    "rejects a %s target on a route with no endpoint to check",
    (type) => {
      expect(
        resolveModelMapping({
          requestedModel: "alias",
          rules: [rule("exact", "alias", type)],
          models: [...models, makeModel(type, { enabled: false, type })],
          endpoint: null,
        }),
      ).toMatchObject({ status: "invalid-target", reason: "not-chat" })
    },
  )
})

function modelfile(name: string, from: string): Modelfile {
  return { name, from, file: `${name}.Modelfile` }
}

/** Capture `consola.warn` without printing; the preload restores it. */
function quietWarn() {
  const silent = Object.assign(() => {}, { raw: () => {} })
  return spyOn(consola, "warn").mockImplementation(silent)
}

function registry(...entries: Array<Modelfile>): Map<string, Modelfile> {
  return new Map(entries.map((entry) => [entry.name, entry]))
}

function okFile(modelfile: Modelfile): ModelfileFile {
  return {
    file: modelfile.file,
    name: modelfile.name,
    result: { ok: true, modelfile },
  }
}

function parsedFile(file: string, name: string, from: string): ModelfileFile {
  return { file, name, result: { ok: true, modelfile: { name, from, file } } }
}

describe("resolveModelMapping with Modelfiles", () => {
  const catalog = [
    ...models,
    makeModel("claude-opus-5.5"),
    makeModel("claude-haiku-5.5"),
  ]

  it("resolves a Modelfile name to its FROM model", () => {
    const entry = modelfile("opus-high", "claude-opus-5.5")
    expect(
      resolveModelMapping({
        requestedModel: "opus-high",
        rules: [],
        models: catalog,
        endpoint: "/responses",
        modelfiles: registry(entry),
      }),
    ).toEqual({
      status: "resolved",
      requestedModel: "opus-high",
      resolvedModel: "claude-opus-5.5",
      model: catalog[2],
      modelfile: entry,
    })
  })

  it("wins over a modelMappings rule for the same name", () => {
    const result = resolveModelMapping({
      requestedModel: "opus-high",
      rules: [rule("exact", "opus-high", "gpt-5.6-luna")],
      models: catalog,
      endpoint: "/responses",
      modelfiles: registry(modelfile("opus-high", "claude-opus-5.5")),
    })
    expect(result).toMatchObject({
      status: "resolved",
      resolvedModel: "claude-opus-5.5",
    })
    expect(result).toHaveProperty("modelfile.name", "opus-high")
  })

  it("ignores a Modelfile named like a real model, without logging", () => {
    const warn = quietWarn()
    const options = {
      requestedModel: "claude-opus-5.5",
      rules: [],
      models: catalog,
      endpoint: "/responses",
      modelfiles: registry(modelfile("claude-opus-5.5", "gpt-6-sol")),
    }
    const first = resolveModelMapping(options)
    const second = resolveModelMapping(options)

    expect(first).toEqual({
      status: "unmatched",
      requestedModel: "claude-opus-5.5",
      resolvedModel: "claude-opus-5.5",
    })
    expect(second).toEqual(first)
    expect(first).not.toHaveProperty("modelfile")
    // Its status says why; resolution itself doesn't log.
    expect(warn).not.toHaveBeenCalled()
  })

  it("lets a modelMappings rule apply to a shadowing Modelfile name", () => {
    quietWarn()
    expect(
      resolveModelMapping({
        requestedModel: "gpt-6-astra",
        rules: [rule("exact", "gpt-6-astra", "gpt-5.6-luna")],
        models: catalog,
        endpoint: "/responses",
        modelfiles: registry(modelfile("gpt-6-astra", "claude-opus-5.5")),
      }),
    ).toMatchObject({ status: "resolved", resolvedModel: "gpt-5.6-luna" })
  })

  it("reports a FROM missing from the catalog", () => {
    quietWarn()
    const entry = modelfile("ghost", "no-such-model")
    expect(
      resolveModelMapping({
        requestedModel: "ghost",
        rules: [],
        models: catalog,
        endpoint: "/responses",
        modelfiles: registry(entry),
      }),
    ).toEqual({
      status: "invalid-target",
      reason: "missing",
      requestedModel: "ghost",
      resolvedModel: "no-such-model",
      modelfile: entry,
    })
  })

  it("rejects a FROM that is not a chat model", () => {
    quietWarn()
    const entry = modelfile("embedder", "text-embed")
    expect(
      resolveModelMapping({
        requestedModel: "embedder",
        rules: [],
        models: [
          ...catalog,
          makeModel("text-embed", { type: "embeddings", enabled: false }),
        ],
        endpoint: "/responses",
        modelfiles: registry(entry),
      }),
    ).toMatchObject({
      status: "invalid-target",
      reason: "not-chat",
      modelfile: entry,
    })
  })

  it("rejects a FROM without the route's endpoint", () => {
    const entry = modelfile("chatty", "chat-only")
    expect(
      resolveModelMapping({
        requestedModel: "chatty",
        rules: [],
        models: [
          ...catalog,
          makeModel("chat-only", { endpoints: ["/chat/completions"] }),
        ],
        endpoint: "/responses",
        modelfiles: registry(entry),
      }),
    ).toMatchObject({
      status: "invalid-target",
      reason: "unsupported-endpoint",
      modelfile: entry,
    })
  })

  it("leaves names with no Modelfile to the rules", () => {
    expect(
      resolveModelMapping({
        requestedModel: "other",
        rules: [rule("exact", "other", "gpt-5.6-luna")],
        models: catalog,
        endpoint: "/responses",
        modelfiles: registry(modelfile("opus-high", "claude-opus-5.5")),
      }),
    ).toEqual({
      status: "resolved",
      requestedModel: "other",
      resolvedModel: "gpt-5.6-luna",
      model: models[0],
    })
  })
})

describe("names no Modelfile answers to", () => {
  const catalog = [...models, makeModel("claude-opus-5.5")]

  it("answers 400 for a name two files claim, naming both", () => {
    const set = modelfileSet([
      parsedFile("/m/opus.Modelfile", "opus", "claude-opus-5.5"),
      parsedFile("/m/opus.modelfile", "opus", "gpt-6-sol"),
    ])
    const result = resolveModelMapping({
      requestedModel: "opus",
      rules: [],
      models: catalog,
      endpoint: null,
      modelfiles: set,
    })
    expect(result).toMatchObject({
      status: "invalid-target",
      reason: "modelfile-blocked",
    })
    if (result.status !== "invalid-target") throw new Error("expected 400")
    expect(modelMappingErrorBody(result).error.message).toBe(
      'Modelfile name "opus" is claimed by opus.Modelfile and opus.modelfile, so none of them is used. Rename or remove all but one.',
    )
  })

  it("answers 400 for a name whose only file doesn't parse", () => {
    const set = modelfileSet([
      {
        file: "/m/broken.Modelfile",
        name: "broken",
        result: {
          ok: false,
          line: 2,
          message: "BANANA isn't a Modelfile instruction",
        },
      },
    ])
    const result = resolveModelMapping({
      requestedModel: "broken",
      rules: [],
      models: catalog,
      endpoint: null,
      modelfiles: set,
    })
    if (result.status !== "invalid-target") throw new Error("expected 400")
    expect(modelMappingErrorBody(result).error.message).toBe(
      `Modelfile "broken" (broken.Modelfile) can't be used: BANANA isn't a Modelfile instruction (line 2).`,
    )
  })

  it("serves a real model whose id two files claim", () => {
    const set = modelfileSet([
      parsedFile(
        "/m/claude-opus-5.5.Modelfile",
        "claude-opus-5.5",
        "gpt-6-sol",
      ),
      parsedFile(
        "/m/claude-opus-5.5.modelfile",
        "claude-opus-5.5",
        "gpt-6-sol",
      ),
    ])
    expect(
      resolveModelMapping({
        requestedModel: "claude-opus-5.5",
        rules: [],
        models: catalog,
        endpoint: null,
        modelfiles: set,
      }),
    ).toMatchObject({ status: "unmatched" })
  })
})

describe("a Modelfile whose FROM can't be used", () => {
  const catalog = [...models, makeModel("claude-opus-5.5")]

  it("names the Modelfile in a 400 without its folder", () => {
    quietWarn()
    const entry = {
      ...modelfile("ghost", "no-such-model"),
      file: "/home/someone/.local/share/maximal/models/ghost.Modelfile",
    }
    const result = resolveModelMapping({
      requestedModel: "ghost",
      rules: [],
      models: catalog,
      endpoint: null,
      modelfiles: registry(entry),
    })
    if (result.status !== "invalid-target") {
      throw new Error(`expected invalid target, got ${result.status}`)
    }

    expect(modelMappingErrorBody(result)).toEqual({
      error: {
        message:
          'Modelfile "ghost" (ghost.Modelfile) targets unavailable model "no-such-model".',
        type: "invalid_request_error",
      },
    })
  })

  it("doesn't log about a FROM, whatever the route", () => {
    const warn = quietWarn()
    resolveModelMapping({
      requestedModel: "chatty",
      rules: [],
      models: [
        ...catalog,
        makeModel("chat-only", { endpoints: ["/chat/completions"] }),
      ],
      endpoint: "/responses",
      modelfiles: registry(modelfile("chatty", "chat-only")),
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it("doesn't warn before the catalog has loaded", () => {
    const warn = quietWarn()
    expect(
      resolveModelMapping({
        requestedModel: "early",
        rules: [],
        models: [],
        endpoint: null,
        modelfiles: registry(modelfile("early", "claude-opus-5.5")),
      }),
    ).toMatchObject({ status: "invalid-target", reason: "missing" })
    expect(warn).not.toHaveBeenCalled()
  })

  it("resolves a FROM in the dash-date form the Anthropic list shows", () => {
    const entry = modelfile("opus-dated", "claude-opus-5-5-20260301")
    expect(
      resolveModelMapping({
        requestedModel: "opus-dated",
        rules: [],
        models: catalog,
        endpoint: null,
        modelfiles: registry(entry),
      }),
    ).toEqual({
      status: "resolved",
      requestedModel: "opus-dated",
      resolvedModel: "claude-opus-5.5",
      model: catalog[2],
      modelfile: entry,
    })
  })
})

describe("resolveAnthropicModelAlias with Modelfiles", () => {
  const catalog = [
    makeModel("claude-haiku-5.5"),
    makeModel("claude-haiku-4.5"),
    makeModel("claude-opus-5.5"),
  ]

  it("resolves a Modelfile before tier resolution", () => {
    const entry = modelfile("haiku-fast", "claude-haiku-5.5")
    const result = resolveAnthropicModelAlias({
      requestedModel: "haiku-fast",
      rules: [],
      config: { haikuModel: "claude-haiku-4.5" },
      models: catalog,
      modelfiles: registry(entry),
    })
    expect(result).toMatchObject({
      status: "resolved",
      resolvedModel: "claude-haiku-5.5",
      modelfile: entry,
    })
  })

  it("returns an invalid Modelfile target without falling back to a tier", () => {
    quietWarn()
    const entry = modelfile("haiku-gone", "claude-haiku-9")
    expect(
      resolveAnthropicModelAlias({
        requestedModel: "haiku-gone",
        rules: [],
        config: { haikuModel: "claude-haiku-4.5" },
        models: catalog,
        modelfiles: registry(entry),
      }),
    ).toMatchObject({
      status: "invalid-target",
      reason: "missing",
      modelfile: entry,
    })
  })

  it("still tier-resolves a normal Haiku id when Modelfiles exist", () => {
    const result = resolveAnthropicModelAlias({
      requestedModel: "claude-haiku-4-5-20251001",
      rules: [],
      config: { haikuModel: "claude-haiku-5.5" },
      models: catalog,
      modelfiles: registry(modelfile("haiku-fast", "claude-haiku-5.5")),
    })
    expect(result).toMatchObject({
      status: "resolved",
      resolvedModel: "claude-haiku-5.5",
    })
    expect(result).not.toHaveProperty("modelfile")
  })
})

describe("ALIAS in resolution", () => {
  const catalog = [...models, makeModel("claude-opus-5.5")]
  const opus = {
    ...modelfile("opus", "claude-opus-5.5"),
    aliases: ["claude-opus-5.5", "big"],
  }

  function resolve(requestedModel: string, set: ModelfileSet) {
    return resolveModelMapping({
      requestedModel,
      rules: [],
      models: catalog,
      endpoint: null,
      modelfiles: set,
    })
  }

  it("an alias resolves to the file's FROM", () => {
    expect(resolve("big", modelfileSet([okFile(opus)]))).toMatchObject({
      status: "resolved",
      resolvedModel: "claude-opus-5.5",
      modelfile: opus,
    })
  })

  it("an alias that is a real model id stands in for it", () => {
    expect(
      resolve("claude-opus-5.5", modelfileSet([okFile(opus)])),
    ).toMatchObject({ status: "resolved", modelfile: opus })
  })

  it("a clashing alias of a real id answers 400 rather than serving the real model", () => {
    const other = {
      ...modelfile("other", "gpt-5.6-luna"),
      aliases: ["claude-opus-5.5"],
    }
    const result = resolve(
      "claude-opus-5.5",
      modelfileSet([okFile(opus), okFile(other)]),
    )
    if (result.status !== "invalid-target") throw new Error("expected 400")
    expect(modelMappingErrorBody(result).error.message).toBe(
      'Modelfile name "claude-opus-5.5" is claimed by opus.Modelfile and other.Modelfile, so none of them is used. Rename or remove all but one.',
    )
  })

  it("another name of a clashing file says which name clashes", () => {
    const other = {
      ...modelfile("other", "gpt-5.6-luna"),
      aliases: ["claude-opus-5.5"],
    }
    const result = resolve("big", modelfileSet([okFile(opus), okFile(other)]))
    if (result.status !== "invalid-target") throw new Error("expected 400")
    expect(modelMappingErrorBody(result).error.message).toBe(
      'Modelfile name "big" isn\'t used: "claude-opus-5.5" is claimed by opus.Modelfile and other.Modelfile, so none of them is used. Rename or remove all but one.',
    )
  })

  it("an alias of a file named like a real model answers 400 with the fix", () => {
    const named = {
      ...modelfile("claude-opus-5.5", "claude-opus-5.5"),
      aliases: ["deep"],
    }
    const set = modelfileSet([okFile(named)])
    const result = resolve("deep", set)
    if (result.status !== "invalid-target") throw new Error("expected 400")
    expect(modelMappingErrorBody(result).error.message).toBe(
      'Modelfile "deep" (claude-opus-5.5.Modelfile) isn\'t used: its file name "claude-opus-5.5" is the id of a real model. Rename the file, and use ALIAS to stand in for "claude-opus-5.5".',
    )
    // The real id itself still goes to the real model.
    expect(resolve("claude-opus-5.5", set)).toMatchObject({
      status: "unmatched",
    })
  })
})

describe("review fixes for ALIAS", () => {
  const catalog = [
    ...models,
    makeModel("claude-opus-5.5"),
    makeModel("claude-haiku-4.5"),
  ]
  function resolve(requestedModel: string, set: ModelfileSet) {
    return resolveModelMapping({
      requestedModel,
      rules: [],
      models: catalog,
      endpoint: null,
      modelfiles: set,
    })
  }

  it("a broken file still claims its aliases, so a real id it claims answers 400", () => {
    const set = modelfileSet([
      {
        file: "/m/opus.Modelfile",
        name: "opus",
        result: {
          ok: false,
          line: 3,
          message: "PARAMETER reasoning_efort isn't supported yet",
          aliases: ["claude-opus-5.5"],
        },
      },
    ])
    expect(resolve("claude-opus-5.5", set)).toMatchObject({
      status: "invalid-target",
      reason: "modelfile-blocked",
    })
  })

  it("a broken file clashes with a valid one over an alias", () => {
    const valid = { ...modelfile("b", "claude-opus-5.5"), aliases: ["x"] }
    const set = modelfileSet([
      {
        file: "/m/a.Modelfile",
        name: "a",
        result: { ok: false, line: 2, message: "oops", aliases: ["x"] },
      },
      okFile(valid),
    ])
    expect(resolve("x", set)).toMatchObject({
      status: "invalid-target",
      reason: "modelfile-blocked",
    })
  })

  it("a dash-date ALIAS stands in for the dotted id the routes look up", () => {
    const opus = {
      ...modelfile("opus", "claude-opus-5.5"),
      aliases: ["claude-opus-5-5-20260301"],
    }
    expect(
      resolve("claude-opus-5.5", modelfileSet([okFile(opus)])),
    ).toMatchObject({ status: "resolved", modelfile: opus })
  })

  it("a file named in dash-date form is named like a real model", () => {
    const named = modelfile("claude-opus-5-5-20260301", "gpt-5.6-luna")
    expect(
      resolve("claude-opus-5.5", modelfileSet([okFile(named)])),
    ).toMatchObject({ status: "unmatched" })
  })

  it("an ALIAS on a Haiku tier target applies to tier-mapped requests", () => {
    const fast = {
      ...modelfile("haiku-fast", "claude-haiku-4.5"),
      aliases: ["claude-haiku-4.5"],
    }
    expect(
      resolveAnthropicModelAlias({
        requestedModel: "claude-haiku-4-5-20251001",
        rules: [],
        config: { haikuModel: "claude-haiku-4.5" },
        models: catalog,
        modelfiles: modelfileSet([okFile(fast)]),
      }),
    ).toMatchObject({
      status: "resolved",
      requestedModel: "claude-haiku-4-5-20251001",
      modelfile: fast,
    })
  })
})
