/**
 * Wire contract for GET /models and /v1/models (`src/routes/models/route.ts`).
 *
 * The endpoint serves one catalog in the shape the client's protocol expects:
 * OpenAI by default, Anthropic when signalled (anthropic-version header or an
 * anthropic/claude user-agent). Neither shape may leak raw Copilot fields
 * (billing, capabilities internals, policy, model_picker_*, supported_endpoints)
 * — the leak that shipped when the handler spread `...model`, which can make a
 * strict client (Claude Desktop's picker) reject the list and render empty.
 */

import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test"
import { Hono } from "hono"

import { getConfig, writeConfig } from "~/lib/config/config"
import { setPluginGateway } from "~/lib/plugins/gateway"
import { setModels } from "~/lib/runtime-state/state"
import { modelRoutes } from "~/routes/models/route"
import { normalizeModel, type Model } from "~/services/copilot/get-models"

const originalConfig = getConfig()

const LEAK_VECTORS = [
  "billing",
  "capabilities", // OpenAI entries must not carry it; Anthropic carries a DIFFERENT shape (checked separately)
  "policy",
  "vendor",
  "name",
  "version",
  "preview",
  "model_picker_enabled",
  "supported_endpoints",
]

/** A model carrying the full raw Copilot field set the upstream returns. */
function richModel(over: Partial<Model> = {}): Model {
  return {
    id: over.id ?? "claude-opus-4.6",
    name: over.name ?? "Claude Opus 4.6",
    vendor: "anthropic",
    version: "1",
    object: "model",
    model_picker_enabled: true,
    preview: false,
    billing: { is_premium: true, multiplier: 1 },
    policy: { state: "enabled", terms: "..." },
    supported_endpoints: ["/v1/messages"],
    capabilities: {
      family: "claude-opus-4.6",
      object: "model_capabilities",
      tokenizer: "o200k_base",
      type: "chat",
      limits: {
        max_context_window_tokens: 1_000_000,
        max_output_tokens: 64_000,
      },
      supports: {
        tool_calls: true,
        streaming: true,
        vision: true,
        structured_outputs: true,
        adaptive_thinking: true,
      },
    },
    ...over,
  }
}

function buildApp() {
  const app = new Hono()
  app.route("/v1/models", modelRoutes)
  return app
}

interface Entry {
  [k: string]: unknown
}

beforeEach(() => {
  // No plugin gateway: a gateway another test file left running would filter
  // the operation models (`served-models.ts`).
  setPluginGateway(undefined)
  writeConfig({
    modelMappings: [
      {
        match: { type: "exact", value: "catalog-alias" },
        target: "claude-opus-4.6",
      },
    ],
  })
  setModels({ object: "list", data: [richModel()] })
})

afterEach(() => {
  setModels({ object: "list", data: [richModel()] })
})

afterAll(() => {
  writeConfig(originalConfig)
})

describe("GET /v1/models — input limits", () => {
  for (const protocol of ["openai", "anthropic"]) {
    test.each([
      [
        { max_prompt_tokens: 272_000, max_context_window_tokens: 400_000 },
        272_000,
      ],
      [
        { max_prompt_tokens: 400_000, max_context_window_tokens: 400_000 },
        400_000,
      ],
      [{ max_context_window_tokens: 400_000 }, 400_000],
      [{ max_prompt_tokens: 272_000 }, 272_000],
      [{}, 0],
    ] as const)(
      `${protocol} reports %j as %i input tokens`,
      async (limits, expected) => {
        const model = richModel()
        model.capabilities.limits = { ...limits, max_output_tokens: 32_000 }
        setModels({ object: "list", data: [model] })
        const res = await buildApp().request("/v1/models", {
          headers: { "user-agent": `${protocol}/test` },
        })
        const { data } = (await res.json()) as { data: Array<Entry> }
        const discriminator = protocol === "anthropic" ? "type" : "object"
        expect(data[0]).toHaveProperty(discriminator, "model")
        expect(data[0].max_input_tokens).toBe(expected)
        expect(data[0].max_tokens).toBe(32_000)
      },
    )
  }
})

describe("GET /v1/models — OpenAI default (no protocol signal)", () => {
  test("returns the OpenAI list shape with only OpenAI + gateway discovery fields", async () => {
    const res = await buildApp().request("/v1/models")
    expect(res.status).toBe(200)
    const body = (await res.json()) as { object: string; data: Array<Entry> }
    expect(body.object).toBe("list")
    const entry = body.data[0]
    expect(Object.keys(entry).sort()).toEqual(
      [
        "created",
        "display_name",
        "id",
        "max_input_tokens",
        "max_tokens",
        "object",
        "owned_by",
      ].sort(),
    )
    expect(entry.id).toBe("claude-opus-4-6-20260301")
    expect(body.data.some((model) => model.id === "catalog-alias")).toBe(false)
    expect(entry.object).toBe("model")
    expect(entry.owned_by).toBe("anthropic")
    expect(entry.display_name).toBe("Claude Opus 4.6")
    expect(entry.max_input_tokens).toBe(1_000_000)
    expect(entry.max_tokens).toBe(64_000)
    for (const leaked of LEAK_VECTORS) expect(entry[leaked]).toBeUndefined()
  })

  test("an openai/* user-agent still gets OpenAI shape", async () => {
    const res = await buildApp().request("/v1/models", {
      headers: { "user-agent": "openai/python 1.0" },
    })
    const body = (await res.json()) as { object?: string }
    expect(body.object).toBe("list")
  })
})

describe("GET /v1/models — Anthropic shape on signal", () => {
  test("anthropic-version header yields the Anthropic Models envelope", async () => {
    const res = await buildApp().request("/v1/models", {
      headers: { "anthropic-version": "2023-06-01" },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      object?: string
      data: Array<Entry>
      first_id: string | null
      has_more: boolean
      last_id: string | null
    }
    // Anthropic envelope: no object:"list"; pagination cursors present.
    expect(body.object).toBeUndefined()
    expect(body.has_more).toBe(false)
    expect(body.first_id).toBe("claude-opus-4-6-20260301")
    expect(body.last_id).toBe("claude-opus-4-6-20260301")

    const entry = body.data[0]
    expect(entry.type).toBe("model")
    expect(entry.display_name).toBe("Claude Opus 4.6")
    expect(entry.max_input_tokens).toBe(1_000_000)
    expect(entry.max_tokens).toBe(64_000)
    // Anthropic capability shape ({supported:boolean}), derived from Copilot supports.
    expect(entry.capabilities).toEqual({
      image_input: { supported: true },
      pdf_input: { supported: false },
      structured_outputs: { supported: true },
      thinking: { supported: true },
    })
    // OpenAI-only fields absent.
    expect(entry.object).toBeUndefined()
    expect(entry.created).toBeUndefined()
    expect(entry.owned_by).toBeUndefined()
    // Raw Copilot leak vectors absent (billing/policy/vendor/etc.).
    for (const leaked of ["billing", "policy", "vendor", "name", "version"]) {
      expect(entry[leaked]).toBeUndefined()
    }
  })

  test("a real model row has exactly the Anthropic fields", async () => {
    const res = await buildApp().request("/v1/models", {
      headers: { "anthropic-version": "2023-06-01" },
    })
    const body = (await res.json()) as { data: Array<Entry> }
    expect(Object.keys(body.data[0]).sort()).toEqual(
      [
        "capabilities",
        "created_at",
        "display_name",
        "id",
        "max_input_tokens",
        "max_tokens",
        "type",
      ].sort(),
    )
  })

  test("an anthropic/* user-agent also yields the Anthropic envelope", async () => {
    const res = await buildApp().request("/v1/models", {
      headers: { "user-agent": "anthropic/typescript 0.30" },
    })
    const body = (await res.json()) as { object?: string; data: Array<Entry> }
    expect(body.object).toBeUndefined()
    expect(body.data[0].type).toBe("model")
  })

  test("x-api-key alone still gets OpenAI shape while anthropic-beta yields Anthropic envelope", async () => {
    const resKey = await buildApp().request("/v1/models", {
      headers: { "x-api-key": "dummy" },
    })
    const bodyKey = (await resKey.json()) as {
      object?: string
      data: Array<Entry>
    }
    expect(bodyKey.object).toBe("list")
    expect(bodyKey.data[0].object).toBe("model")

    const resBeta = await buildApp().request("/v1/models", {
      headers: { "anthropic-beta": "interleaved-thinking-2025-05-14" },
    })
    const bodyBeta = (await resBeta.json()) as {
      object?: string
      data: Array<Entry>
    }
    expect(bodyBeta.object).toBeUndefined()
    expect(bodyBeta.data[0].type).toBe("model")
  })

  test("reports a prompt-only limit and forwards description in both formats", async () => {
    setModels({
      object: "list",
      data: [
        richModel({
          description: "High-capability reasoning model",
          capabilities: {
            family: "claude-opus-4.6",
            object: "model_capabilities",
            tokenizer: "o200k_base",
            type: "chat",
            limits: {
              max_prompt_tokens: 200_000,
              max_output_tokens: 32_000,
            },
            supports: {},
          },
        }),
      ],
    })

    const resAnthropic = await buildApp().request("/v1/models", {
      headers: { "anthropic-version": "2023-06-01" },
    })
    const bodyAnthropic = (await resAnthropic.json()) as { data: Array<Entry> }
    expect(bodyAnthropic.data[0].max_input_tokens).toBe(200_000)
    expect(bodyAnthropic.data[0].max_tokens).toBe(32_000)
    expect(bodyAnthropic.data[0].description).toBe(
      "High-capability reasoning model",
    )

    const resOpenAi = await buildApp().request("/v1/models")
    const bodyOpenAi = (await resOpenAi.json()) as { data: Array<Entry> }
    expect(bodyOpenAi.data[0].max_input_tokens).toBe(200_000)
    expect(bodyOpenAi.data[0].max_tokens).toBe(32_000)
    expect(bodyOpenAi.data[0].description).toBe(
      "High-capability reasoning model",
    )
  })

  test("tolerates boundary-normalized sparse models and ignores whitespace-only protocol headers", async () => {
    setModels({
      object: "list",
      data: [
        normalizeModel({
          id: "sparse-model",
          name: "Sparse Model",
          object: "model",
          vendor: "openai",
          version: "1",
          preview: false,
          model_picker_enabled: true,
          capabilities: {
            family: "sparse",
            object: "model_capabilities",
            tokenizer: "o200k_base",
            type: "chat",
            limits: {},
            supports: {},
          },
        }),
      ],
    })

    const res = await buildApp().request("/v1/models", {
      headers: { "anthropic-beta": "   " },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { object?: string; data: Array<Entry> }
    expect(body.object).toBe("list")
    expect(body.data[0].max_input_tokens).toBe(0)
    expect(body.data[0].max_tokens).toBe(0)
  })
})

/** A hidden model of a non-chat type, served on its own endpoints (or, for
 *  embeddings, with none listed). */
function passThroughOnly(
  id: string,
  type: string,
  supported_endpoints?: Array<string>,
): Model {
  const base = richModel({ id, model_picker_enabled: false })
  return {
    ...base,
    supported_endpoints,
    capabilities: { ...base.capabilities, type },
  }
}

describe("GET /v1/models — which models each shape lists", () => {
  beforeEach(() => {
    setModels({
      object: "list",
      data: [
        richModel(),
        passThroughOnly("gpt-image-test", "image", [
          "/v1/images/generations",
          "/v1/images/edits",
        ]),
        passThroughOnly("decisions-test", "decisions", ["/v1/decisions"]),
        passThroughOnly("systemone-test", "decisions", ["/v1/systemone"]),
        passThroughOnly("text-embedding-test", "embeddings"),
      ],
    })
  })

  test("the Anthropic list keeps only models /v1/messages can serve", async () => {
    const res = await buildApp().request("/v1/models", {
      headers: { "anthropic-version": "2023-06-01" },
    })
    const body = (await res.json()) as {
      data: Array<Entry>
      first_id: string | null
      last_id: string | null
    }
    expect(body.data.map((entry) => entry.id)).toEqual([
      "claude-opus-4-6-20260301",
    ])
    expect(body.last_id).toBe("claude-opus-4-6-20260301")
  })

  test("the OpenAI list keeps image, decisions and embeddings models", async () => {
    const res = await buildApp().request("/v1/models")
    const body = (await res.json()) as { data: Array<Entry> }
    expect(body.data.map((entry) => entry.id)).toEqual([
      "claude-opus-4-6-20260301",
      "gpt-image-test",
      "decisions-test",
      "systemone-test",
      "text-embedding-test",
    ])
  })
})
