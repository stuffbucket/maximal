import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { Model } from "~/services/copilot/get-models"

import { resolveModelMapping } from "~/lib/models/model-mapping"
import { aliasModels } from "~/lib/models/modelfile-listing"
import {
  __setModelfileRegistryForTests,
  createModelfileRegistry,
  type Modelfile,
  modelfiles,
} from "~/lib/models/modelfiles"
import { setModels, state } from "~/lib/runtime-state/state"
import { modelRoutes } from "~/routes/models/route"

// Aliases appear in every model list the route serves. The registry reads a
// temp dir; the catalog is seeded through setModels.

function model(
  id: string,
  endpoints: Array<string>,
  limits: { max_prompt_tokens: number; max_output_tokens: number },
): Model {
  return {
    capabilities: {
      family: id,
      limits,
      object: "model_capabilities",
      supports: { reasoning_effort: ["low", "medium", "high"] },
      tokenizer: "o200k_base",
      type: "chat",
    },
    id,
    model_picker_enabled: true,
    name: `Name of ${id}`,
    object: "model",
    preview: false,
    supported_endpoints: endpoints,
    vendor: "test",
    version: "1",
  }
}

const OPUS = model("claude-opus-5.5", ["/v1/messages"], {
  max_prompt_tokens: 200_000,
  max_output_tokens: 32_000,
})
const OPUS_XHIGH = model("claude-opus-5.5-xhigh", ["/v1/messages"], {
  max_prompt_tokens: 150_000,
  max_output_tokens: 16_000,
})
const GPT = model("gpt-test", ["/responses", "/chat/completions"], {
  max_prompt_tokens: 272_000,
  max_output_tokens: 64_000,
})
const CHAT_ONLY = model("chat-only", ["/chat/completions"], {
  max_prompt_tokens: 100_000,
  max_output_tokens: 8000,
})

let dir: string
let warn: ReturnType<typeof spyOn<typeof consola, "warn">>

function writeModelfile(name: string, text: string): void {
  fs.writeFileSync(path.join(dir, `${name}.Modelfile`), text)
}

function app(): Hono {
  const hono = new Hono()
  hono.route("/v1/models", modelRoutes)
  return hono
}

type Entry = Record<string, unknown>

async function list(
  url: string,
  headers: Record<string, string> = {},
): Promise<Array<Entry>> {
  const res = await app().request(url, { headers })
  expect(res.status).toBe(200)
  const body = (await res.json()) as {
    data: Array<Entry>
    models?: Array<Entry>
  }
  return url.includes("client_version") ? (body.models ?? []) : body.data
}

const ANTHROPIC = { "anthropic-version": "2023-06-01" }

beforeEach(() => {
  // Capture warnings without printing them; the preload restores the spy.
  const silent = Object.assign(() => {}, { raw: () => {} })
  warn = spyOn(consola, "warn").mockImplementation(silent)
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "modelfiles-listing-"))
  __setModelfileRegistryForTests(
    createModelfileRegistry({ dir, minRescanMs: 0 }),
  )
  setModels({ object: "list", data: [OPUS, GPT, CHAT_ONLY] })
})

afterEach(() => {
  __setModelfileRegistryForTests(undefined)
  fs.rmSync(dir, { recursive: true, force: true })
})

function file(name: string, from: string): Modelfile {
  return { name, from, file: `${name}.Modelfile` }
}

describe("aliasModels", () => {
  test("clones the FROM model under the alias name, in map order", () => {
    const bFile = file("b-alias", "gpt-test")
    const files = new Map([
      ["b-alias", bFile],
      ["a-alias", file("a-alias", "claude-opus-5.5")],
    ])
    const out = aliasModels([OPUS, GPT], files)
    expect(out.map((row) => row.model.id)).toEqual(["b-alias", "a-alias"])
    expect(out[0]?.model).toEqual({ ...GPT, id: "b-alias", name: "b-alias" })
    expect(out[0]?.modelfile).toBe(bFile)
  })

  test("skips a missing FROM and a name that is already a model id", () => {
    const files = new Map([
      ["ghost", file("ghost", "nope")],
      ["gpt-test", file("gpt-test", "claude-opus-5.5")],
    ])
    expect(aliasModels([OPUS, GPT], files)).toEqual([])
  })
})

describe("alias in the model lists", () => {
  beforeEach(() => {
    writeModelfile(
      "opus-high",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort high\n",
    )
  })

  test("OpenAI list carries the FROM limits under the alias name", async () => {
    const alias = (await list("/v1/models")).find((m) => m.id === "opus-high")
    expect(alias).toMatchObject({
      display_name: "opus-high",
      max_input_tokens: 200_000,
      max_tokens: 32_000,
    })
  })

  test("Anthropic list includes it", async () => {
    const alias = (await list("/v1/models", ANTHROPIC)).find(
      (m) => m.id === "opus-high",
    )
    expect(alias).toMatchObject({
      display_name: "opus-high",
      max_input_tokens: 200_000,
      max_tokens: 32_000,
    })
  })

  test("Codex list reuses the FROM entry with the Modelfile's effort", async () => {
    writeModelfile(
      "gpt-high",
      "FROM gpt-test\nPARAMETER reasoning_effort high\n",
    )
    const models = await list("/v1/models?client_version=0.146.1")
    const base = models.find((m) => m.slug === "gpt-test")
    const alias = models.find((m) => m.slug === "gpt-high")
    expect(alias).toBeDefined()
    expect(alias?.display_name).toBe("gpt-high")
    expect(alias?.base_instructions).toBe(base?.base_instructions)
    expect(alias?.default_reasoning_level).toBe("high")
    expect(alias?.auto_review_model_override).toBe("gpt-test")
    expect(base?.default_reasoning_level).not.toBe("high")
  })

  test("a Modelfile effort is clipped to the FROM model's levels", async () => {
    writeModelfile(
      "gpt-max",
      "FROM gpt-test\nPARAMETER reasoning_effort xhigh\n",
    )
    const models = await list("/v1/models?client_version=0.146.1")
    expect(
      models.find((m) => m.slug === "gpt-max")?.default_reasoning_level,
    ).toBe("high")
  })

  test("num_ctx is the window every list shows", async () => {
    writeModelfile("gpt-small", "FROM gpt-test\nPARAMETER num_ctx 100k\n")
    for (const headers of [{}, ANTHROPIC]) {
      const alias = (await list("/v1/models", headers)).find(
        (m) => m.id === "gpt-small",
      )
      expect(alias?.max_input_tokens).toBe(100_000)
    }
    const codex = (await list("/v1/models?client_version=0.146.1")).find(
      (m) => m.slug === "gpt-small",
    )
    expect(codex?.context_window).toBe(100_000)
    expect(codex?.max_context_window).toBe(100_000)
  })

  test("an alias whose num_ctx no model can hold is in no list, with one warning", async () => {
    writeModelfile("gpt-huge", "FROM gpt-test\nPARAMETER num_ctx 2m\n")
    for (const [url, headers] of [
      ["/v1/models", {}],
      ["/v1/models", ANTHROPIC],
      ["/v1/models?client_version=0.146.1", {}],
    ] as const) {
      const rows = await list(url, headers)
      expect(rows.some((m) => (m.id ?? m.slug) === "gpt-huge")).toBe(false)
    }
    const warnings = warn.mock.calls.filter((call) =>
      String(call[0]).includes("gpt-huge.Modelfile"),
    )
    expect(warnings).toHaveLength(1)
    expect(String(warnings[0]?.[0])).toContain(
      'num_ctx 2000000 is larger than the 272000-token context window FROM "gpt-test" has',
    )
  })

  test("an alias whose FROM isn't in the catalog is in no list", async () => {
    writeModelfile("ghost", "FROM not-a-model\n")
    for (const [url, headers] of [
      ["/v1/models", {}],
      ["/v1/models", ANTHROPIC],
      ["/v1/models?client_version=0.146.1", {}],
    ] as const) {
      const rows = await list(url, headers)
      expect(rows.some((m) => (m.id ?? m.slug) === "ghost")).toBe(false)
    }
    // A request for it afterwards doesn't warn again.
    resolveModelMapping({
      requestedModel: "ghost",
      rules: [],
      models: state.models?.data ?? [],
      endpoint: "/responses",
      modelfiles: modelfiles(),
    })
    expect(warn.mock.calls.map(([message]) => message as unknown)).toEqual([
      `Modelfile ${path.join(dir, "ghost.Modelfile")}: FROM "not-a-model" isn't in the model catalog.`,
    ])
  })

  test("an alias whose FROM isn't a chat model is in no list, with one warning", async () => {
    const embedder = {
      ...model("text-embed", [], {
        max_prompt_tokens: 8000,
        max_output_tokens: 0,
      }),
      capabilities: { ...GPT.capabilities, type: "embeddings" },
    }
    setModels({ object: "list", data: [OPUS, GPT, CHAT_ONLY, embedder] })
    writeModelfile("embedder", "FROM text-embed\n")
    for (const headers of [{}, ANTHROPIC]) {
      const ids = (await list("/v1/models", headers)).map((m) => m.id)
      expect(ids).not.toContain("embedder")
    }
    expect(warn.mock.calls.map(([message]) => message as unknown)).toEqual([
      `Modelfile ${path.join(dir, "embedder.Modelfile")}: FROM "text-embed" isn't a chat model.`,
    ])
  })

  test("a FROM in the dash-date form is listed with its model's entry", async () => {
    writeModelfile("opus-dated", "FROM claude-opus-5-5-20260301\n")
    const alias = (await list("/v1/models")).find((m) => m.id === "opus-dated")
    expect(alias).toMatchObject({
      display_name: "opus-dated",
      max_input_tokens: 200_000,
      max_tokens: 32_000,
    })
    expect(warn).not.toHaveBeenCalled()
  })

  test("a Modelfile named like a real model isn't listed twice", async () => {
    writeModelfile("gpt-test", "FROM claude-opus-5.5\n")
    const ids = (await list("/v1/models")).map((m) => m.id)
    expect(ids.filter((id) => id === "gpt-test")).toHaveLength(1)
    const slugs = (await list("/v1/models?client_version=0.146.1")).map(
      (m) => m.slug,
    )
    expect(slugs.filter((slug) => slug === "gpt-test")).toHaveLength(1)
  })

  test("a Modelfile named like a model Codex can't drive stays unlisted there", async () => {
    writeModelfile("chat-only", "FROM gpt-test\n")
    const slugs = (await list("/v1/models?client_version=0.146.1")).map(
      (m) => m.slug,
    )
    expect(slugs).not.toContain("chat-only")
  })

  test("an alias of a non-Responses model is absent from Codex only", async () => {
    const codex = await list("/v1/models?client_version=0.146.1")
    expect(codex.some((m) => m.slug === "opus-high")).toBe(false)
    expect((await list("/v1/models")).some((m) => m.id === "opus-high")).toBe(
      true,
    )
  })

  test("the base list keeps its entries ahead of the aliases", async () => {
    const ids = (await list("/v1/models")).map((m) => m.id)
    expect(ids.slice(-2)).toEqual(["chat-only", "opus-high"])
  })
})

describe("variant ids in the catalog", () => {
  beforeEach(() => {
    setModels({ object: "list", data: [OPUS, OPUS_XHIGH, GPT] })
  })

  test("a Modelfile named like a hidden variant is in no list", async () => {
    writeModelfile("claude-opus-5.5-xhigh", "FROM gpt-test\n")
    for (const [url, headers] of [
      ["/v1/models", {}],
      ["/v1/models", ANTHROPIC],
      ["/v1/models?client_version=0.146.1", {}],
    ] as const) {
      const rows = await list(url, headers)
      expect(
        rows.filter((m) => (m.id ?? m.slug) === "claude-opus-5.5-xhigh"),
      ).toEqual([])
    }
  })

  test("a Modelfile whose FROM is a hidden variant is listed with its entry", async () => {
    writeModelfile("opus-deep", "FROM claude-opus-5.5-xhigh\n")
    for (const headers of [{}, ANTHROPIC]) {
      const alias = (await list("/v1/models", headers)).find(
        (m) => m.id === "opus-deep",
      )
      expect(alias).toMatchObject({
        display_name: "opus-deep",
        max_input_tokens: 150_000,
        max_tokens: 16_000,
      })
    }
  })
})

describe("ALIAS in the model lists", () => {
  test("an alias is listed under its own name", async () => {
    writeModelfile("gpt", "FROM gpt-test\nALIAS gpt-4o\n")
    const ids = (await list("/v1/models")).map((m) => m.id)
    expect(ids).toContain("gpt")
    expect(ids).toContain("gpt-4o")
  })

  test("an alias of a real id replaces that model's row, keeping its name", async () => {
    writeModelfile(
      "opus",
      "FROM claude-opus-5.5\nPARAMETER num_ctx 100k\nALIAS claude-opus-5.5\n",
    )
    for (const headers of [{}, ANTHROPIC]) {
      const rows = (await list("/v1/models", headers)).filter(
        (m) =>
          m.id === "claude-opus-5.5" || m.id === "claude-opus-5-5-20260301",
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        display_name: "Name of claude-opus-5.5",
        max_input_tokens: 100_000,
      })
    }
  })

  test("Codex's entry for a real slug is replaced, once", async () => {
    writeModelfile(
      "gpt",
      "FROM gpt-test\nPARAMETER reasoning_effort high\nALIAS gpt-test\n",
    )
    const entries = (await list("/v1/models?client_version=0.146.1")).filter(
      (m) => m.slug === "gpt-test",
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]?.default_reasoning_level).toBe("high")
  })
})

describe("real models an ALIAS claims", () => {
  test("a dash-date ALIAS doesn't add a second row for the model", async () => {
    writeModelfile(
      "opus",
      "FROM claude-opus-5.5\nALIAS claude-opus-5-5-20260301\n",
    )
    for (const headers of [{}, ANTHROPIC]) {
      const rows = (await list("/v1/models", headers)).filter(
        (m) =>
          m.id === "claude-opus-5.5" || m.id === "claude-opus-5-5-20260301",
      )
      expect(rows).toHaveLength(1)
    }
  })

  test("Codex's list drops a real slug an ALIAS takes to a model Codex can't drive", async () => {
    writeModelfile("opus", "FROM claude-opus-5.5\nALIAS gpt-test\n")
    const slugs = (await list("/v1/models?client_version=0.146.1")).map(
      (m) => m.slug,
    )
    expect(slugs).not.toContain("gpt-test")
  })

  test("a real model whose ALIAS can't be used isn't listed", async () => {
    writeModelfile("a", "FROM gpt-test\nALIAS claude-opus-5.5\n")
    writeModelfile("b", "FROM gpt-test\nALIAS claude-opus-5.5\n")
    for (const headers of [{}, ANTHROPIC]) {
      const ids = (await list("/v1/models", headers)).map((m) => m.id)
      expect(ids).not.toContain("claude-opus-5.5")
      expect(ids).not.toContain("claude-opus-5-5-20260301")
    }
  })
})

describe("model lists reread the folder", () => {
  test("a file added since the last read is listed on the next GET", async () => {
    __setModelfileRegistryForTests(
      createModelfileRegistry({ dir, minRescanMs: Infinity }),
    )
    expect((await list("/v1/models")).some((m) => m.id === "late")).toBe(false)

    writeModelfile("late", "FROM gpt-test\n")

    expect((await list("/v1/models")).some((m) => m.id === "late")).toBe(true)
  })
})

function marker(
  name: string,
  from: string,
  aliases: Array<string>,
): Record<string, unknown> {
  return { name, from, aliases }
}

describe("the modelfile marker", () => {
  const CODEX = "/v1/models?client_version=0.146.1"

  beforeEach(() => {
    writeModelfile("gpt", "FROM gpt-test\nALIAS gpt-4o\nALIAS gpt-fast\n")
    writeModelfile("plain", "FROM gpt-test\n")
    writeModelfile(
      "opus",
      "FROM claude-opus-5.5\nPARAMETER num_ctx 100k\nALIAS claude-opus-5.5\n",
    )
  })

  test("a file-name row names its file, FROM and aliases", async () => {
    for (const headers of [{}, ANTHROPIC]) {
      const rows = await list("/v1/models", headers)
      expect(rows.find((m) => m.id === "gpt")?.modelfile).toEqual(
        marker("gpt", "gpt-test", ["gpt-4o", "gpt-fast"]),
      )
    }
  })

  test("a file with no ALIAS has an empty list", async () => {
    for (const headers of [{}, ANTHROPIC]) {
      const rows = await list("/v1/models", headers)
      expect(rows.find((m) => m.id === "plain")?.modelfile).toEqual(
        marker("plain", "gpt-test", []),
      )
    }
  })

  test("an ALIAS row names the file, not the alias", async () => {
    for (const headers of [{}, ANTHROPIC]) {
      const rows = await list("/v1/models", headers)
      expect(rows.find((m) => m.id === "gpt-4o")?.modelfile).toEqual(
        marker("gpt", "gpt-test", ["gpt-4o", "gpt-fast"]),
      )
    }
  })

  test("a real-id ALIAS row is marked and keeps its other fields", async () => {
    for (const headers of [{}, ANTHROPIC]) {
      const rows = await list("/v1/models", headers)
      const row = rows.find(
        (m) =>
          m.id === "claude-opus-5.5" || m.id === "claude-opus-5-5-20260301",
      )
      expect(row).toMatchObject({
        display_name: "Name of claude-opus-5.5",
        max_input_tokens: 100_000,
        max_tokens: 32_000,
        modelfile: marker("opus", "claude-opus-5.5", ["claude-opus-5.5"]),
      })
    }
  })

  test("a real model's row has no modelfile field", async () => {
    for (const headers of [{}, ANTHROPIC]) {
      const rows = await list("/v1/models", headers)
      const real = rows.find((m) => m.id === "chat-only")
      expect(real).toBeDefined()
      expect(real).not.toHaveProperty("modelfile")
    }
  })

  test("the OpenAI and Anthropic rows keep exactly their documented fields", async () => {
    const openai = (await list("/v1/models")).find((m) => m.id === "plain")
    expect(Object.keys(openai ?? {}).sort()).toEqual(
      [
        "created",
        "display_name",
        "id",
        "max_input_tokens",
        "max_tokens",
        "modelfile",
        "object",
        "owned_by",
      ].sort(),
    )
    const row = (await list("/v1/models", ANTHROPIC)).find(
      (m) => m.id === "opus",
    )
    expect(Object.keys(row ?? {}).sort()).toEqual(
      [
        "capabilities",
        "created_at",
        "display_name",
        "id",
        "max_input_tokens",
        "max_tokens",
        "modelfile",
        "type",
      ].sort(),
    )
  })

  test("Codex's catalog rows are unchanged", async () => {
    const rows = await list(CODEX)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row).not.toHaveProperty("modelfile")
    const alias = rows.find((m) => m.slug === "gpt")
    expect(alias).toBeDefined()
    expect(alias).not.toHaveProperty("modelfile")
  })
})
