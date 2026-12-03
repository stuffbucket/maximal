import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"
import { Hono } from "hono"
import fs from "node:fs"
import path from "node:path"

import { __resetBudgetServiceForTests } from "~/lib/budget/runtime"
import { getConfig, writeConfig } from "~/lib/config/config"
import {
  __setModelfileRegistryForTests,
  createModelfileRegistry,
} from "~/lib/models/modelfiles"
import { PATHS } from "~/lib/platform/paths"
import { state } from "~/lib/runtime-state/state"
import { closeUsageStore } from "~/lib/token-usage"
import { completionRoutes } from "~/routes/chat-completions/route"
import { messageRoutes } from "~/routes/messages/route"
import { responsesRoutes } from "~/routes/responses/route"

// Drives each inference route with a Modelfile alias and reads what the
// upstream receives. Modelfiles live in the sandbox's app folder; the catalog
// is seeded and the upstream is a swapped-in fetch, restored after each test.

const DB_PATH_ENV = "COPILOT_API_SQLITE_DB_PATH"
const originalFetch = globalThis.fetch
const originalConfig = getConfig()
const originalAnthropicApiKey = process.env.ANTHROPIC_API_KEY
const originalState = {
  accountType: state.accountType,
  copilotToken: state.copilotToken,
  githubToken: state.githubToken,
  lastRequestTimestamp: state.lastRequestTimestamp,
  manualApprove: state.manualApprove,
  models: state.models,
  rateLimitSeconds: state.rateLimitSeconds,
  rateLimitWait: state.rateLimitWait,
  vsCodeVersion: state.vsCodeVersion,
}

const modelfileDir = path.join(PATHS.APP_DIR, "models")

interface Sent {
  url: string
  body: Record<string, unknown>
}
let sent: Array<Sent> = []

const LMH = ["low", "medium", "high"]

function catalogModel(
  id: string,
  endpoints: Array<string>,
  supports: Record<string, unknown>,
) {
  return {
    capabilities: {
      family: id,
      limits: { max_output_tokens: 1000, max_prompt_tokens: 100_000 },
      object: "model_capabilities",
      supports,
      tokenizer: "o200k_base",
      type: "chat",
    },
    id,
    model_picker_enabled: true,
    name: id,
    object: "model",
    preview: false,
    supported_endpoints: endpoints,
    vendor: "test",
    version: "1",
  }
}

function seedCatalog(): void {
  state.models = {
    object: "list",
    data: [
      catalogModel("claude-opus-5.5", ["/v1/messages"], {
        adaptive_thinking: true,
        reasoning_effort: LMH,
      }),
      catalogModel("claude-opus-5.5-high", ["/v1/messages"], {
        adaptive_thinking: true,
        reasoning_effort: LMH,
      }),
      catalogModel("claude-opus-5.5-xhigh", ["/v1/messages"], {
        adaptive_thinking: true,
        reasoning_effort: LMH,
      }),
      catalogModel("gpt-test", ["/responses", "/chat/completions"], {
        reasoning_effort: LMH,
      }),
      catalogModel("gpt-none", ["/responses"], {
        reasoning_effort: ["none", ...LMH],
      }),
      catalogModel("gpt-flat", ["/responses", "/chat/completions"], {}),
    ],
  }
}

function writeModelfile(name: string, text: string): void {
  fs.mkdirSync(modelfileDir, { recursive: true })
  fs.writeFileSync(path.join(modelfileDir, `${name}.Modelfile`), text)
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  })
}

function upstream(input: string | URL | Request, init?: RequestInit): Response {
  const url = input instanceof Request ? input.url : input.toString()
  const body = JSON.parse((init?.body as string | undefined) ?? "{}") as Record<
    string,
    unknown
  >
  sent.push({ url, body })
  if (url.endsWith("/chat/completions")) {
    return json({
      id: "chatcmpl-1",
      object: "chat.completion",
      created: 0,
      model: body.model,
      choices: [],
    })
  }
  if (url.endsWith("/responses")) {
    return json({
      id: "resp_1",
      model: body.model,
      object: "response",
      status: "completed",
      output: [],
      output_text: "hi",
      usage: {
        input_tokens: 3,
        input_tokens_details: { cached_tokens: 0 },
        output_tokens: 1,
        total_tokens: 4,
      },
    })
  }
  if (url.endsWith("/count_tokens")) return json({ input_tokens: 42 })
  return json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: body.model,
    content: [{ type: "text", text: "hi" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 3, output_tokens: 1 },
  })
}

function app(): Hono {
  const hono = new Hono()
  hono.route("/v1/messages", messageRoutes)
  hono.route("/v1/responses", responsesRoutes)
  hono.route("/v1/chat/completions", completionRoutes)
  return hono
}

async function post(
  route: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const response = await app().request(route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  return response
}

/** The one upstream request of a test. */
function onlySent(): Sent {
  expect(sent).toHaveLength(1)
  return sent[0]
}

const hello = [{ role: "user", content: "hello" }]

const readTool = {
  name: "Read",
  description: "Read a file",
  input_schema: { type: "object", properties: {} },
}

beforeEach(async () => {
  // The upstream calls log the model and the unusable-FROM case warns; keep
  // the output quiet. The preload restores the spies.
  const silent = Object.assign(() => {}, { raw: () => {} })
  for (const level of ["log", "info", "warn"] as const) {
    spyOn(consola, level).mockImplementation(silent)
  }
  process.env[DB_PATH_ENV] = ":memory:"
  await closeUsageStore()
  __resetBudgetServiceForTests()
  writeConfig({ modelMappings: [] })
  state.accountType = "individual"
  state.copilotToken = "test-token"
  state.githubToken = "test-github-token"
  state.manualApprove = false
  state.vsCodeVersion = "1.0.0"
  state.rateLimitWait = false
  state.rateLimitSeconds = undefined
  state.lastRequestTimestamp = undefined
  seedCatalog()
  fs.rmSync(modelfileDir, { recursive: true, force: true })
  __setModelfileRegistryForTests(
    createModelfileRegistry({ dir: modelfileDir, minRescanMs: 0 }),
  )
  sent = []
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise.resolve(upstream(input, init))) as unknown as typeof fetch
})

afterEach(async () => {
  __setModelfileRegistryForTests(undefined)
  fs.rmSync(modelfileDir, { recursive: true, force: true })
  __resetBudgetServiceForTests()
  await closeUsageStore()
  Reflect.deleteProperty(process.env, DB_PATH_ENV)
  if (originalAnthropicApiKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY
  } else {
    process.env.ANTHROPIC_API_KEY = originalAnthropicApiKey
  }
  Object.assign(state, originalState)
  writeConfig(originalConfig)
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
})

describe("POST /v1/messages with a Modelfile", () => {
  test("sends FROM and the Modelfile's effort", async () => {
    writeModelfile(
      "opus-high",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort high\n",
    )

    const response = await post("/v1/messages", {
      model: "opus-high",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.body.model).toBe("claude-opus-5.5")
    expect(request.body.output_config).toEqual({ effort: "high" })
  })

  test("keeps FROM and the Modelfile's effort over a client xhigh, with a variant in the catalog", async () => {
    writeModelfile(
      "opus-high",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort high\n",
    )

    const response = await post("/v1/messages", {
      model: "opus-high",
      max_tokens: 64,
      messages: hello,
      output_config: { effort: "xhigh" },
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.body.model).toBe("claude-opus-5.5")
    expect(request.body.output_config).toEqual({ effort: "high" })
  })

  test("resolves a Modelfile sent in the dash-date form of its name", async () => {
    writeModelfile(
      "claude-opus-5.5-fast",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort low\n",
    )

    const response = await post("/v1/messages", {
      model: "claude-opus-5-5-fast-20260301",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.body.model).toBe("claude-opus-5.5")
    expect(request.body.output_config).toEqual({ effort: "low" })
  })

  test("floors none to low, which Anthropic's effort takes", async () => {
    writeModelfile(
      "opus-none",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort none\n",
    )

    await post("/v1/messages", {
      model: "opus-none",
      max_tokens: 64,
      messages: hello,
    })

    expect(onlySent().body.output_config).toEqual({ effort: "low" })
  })

  test("keeps none for a Responses model that supports it", async () => {
    writeModelfile(
      "gpt-quick",
      "FROM gpt-none\nPARAMETER reasoning_effort none\n",
    )

    const response = await post("/v1/messages", {
      model: "gpt-quick",
      max_tokens: 64,
      messages: hello,
      output_config: { effort: "high" },
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.url).toEndWith("/responses")
    expect(request.body.model).toBe("gpt-none")
    expect(request.body.reasoning).toMatchObject({ effort: "none" })
  })

  // Adaptive thinking is skipped for a forced tool choice and for a client
  // that turns thinking off. The Modelfile's effort still replaces an effort
  // the client sent (made valid for the model), but none is added.
  const skipped: Array<{
    name: string
    effort: string
    extra: Record<string, unknown>
    sentEffort: string
  }> = [
    {
      name: "tool_choice any",
      effort: "none",
      extra: { tools: [readTool], tool_choice: { type: "any" } },
      sentEffort: "low",
    },
    {
      name: "thinking disabled",
      effort: "xhigh",
      extra: { thinking: { type: "disabled" } },
      sentEffort: "high",
    },
  ]

  test.each(skipped)(
    "$name: the Modelfile's effort replaces the client's, and none is added",
    async ({ effort, extra, sentEffort }) => {
      writeModelfile(
        "opus-skip",
        `FROM claude-opus-5.5\nPARAMETER reasoning_effort ${effort}\n`,
      )

      for (const outputConfig of [undefined, { effort: "medium" }]) {
        sent = []
        const response = await post("/v1/messages", {
          model: "opus-skip",
          max_tokens: 64,
          messages: hello,
          ...extra,
          ...(outputConfig ? { output_config: outputConfig } : {}),
        })

        expect(response.status).toBe(200)
        const request = onlySent()
        expect(request.body.model).toBe("claude-opus-5.5")
        expect(request.body.output_config).toEqual(
          outputConfig ? { effort: sentEffort } : undefined,
        )
      }
    },
  )

  test("leaves the client's effort when the Modelfile sets none", async () => {
    writeModelfile("opus-plain", "FROM claude-opus-5.5\n")

    await post("/v1/messages", {
      model: "opus-plain",
      max_tokens: 64,
      messages: hello,
      output_config: { effort: "low" },
    })

    const request = onlySent()
    expect(request.body.model).toBe("claude-opus-5.5")
    expect(request.body.output_config).toEqual({ effort: "low" })
  })
})

describe("POST /v1/messages/count_tokens with a Modelfile", () => {
  test("counts against FROM", async () => {
    process.env.ANTHROPIC_API_KEY = "anthropic_test"
    writeModelfile("opus-high", "FROM claude-opus-5.5\n")

    const response = await post("/v1/messages/count_tokens", {
      model: "opus-high",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ input_tokens: 42 })
    // Anthropic's endpoint takes the dash form of the Copilot id.
    expect(onlySent().body.model).toBe("claude-opus-5-5")
  })
})

describe("POST /v1/responses with a Modelfile", () => {
  test("sends FROM and the Modelfile's effort over the client's", async () => {
    writeModelfile(
      "gpt-deep",
      "FROM gpt-test\nPARAMETER reasoning_effort xhigh\n",
    )

    const response = await post("/v1/responses", {
      model: "gpt-deep",
      input: "hello",
      reasoning: { effort: "low", summary: "auto" },
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.body.model).toBe("gpt-test")
    // xhigh isn't listed for gpt-test, so the nearest level it lists.
    expect(request.body.reasoning).toEqual({ effort: "high", summary: "auto" })
  })

  test("replaces a client effort but adds none when FROM lists no levels", async () => {
    writeModelfile(
      "flat-high",
      "FROM gpt-flat\nPARAMETER reasoning_effort high\n",
    )

    for (const reasoning of [undefined, { effort: "low" }]) {
      sent = []
      const response = await post("/v1/responses", {
        model: "flat-high",
        input: "hello",
        ...(reasoning ? { reasoning } : {}),
      })

      expect(response.status).toBe(200)
      const request = onlySent()
      expect(request.body.model).toBe("gpt-flat")
      expect(request.body.reasoning).toEqual(
        reasoning ? { effort: "high" } : undefined,
      )
    }
  })

  test("keeps the client's effort when the Modelfile sets none", async () => {
    writeModelfile("gpt-plain", "FROM gpt-test\n")

    await post("/v1/responses", {
      model: "gpt-plain",
      input: "hello",
      reasoning: { effort: "low" },
    })

    const request = onlySent()
    expect(request.body.model).toBe("gpt-test")
    expect(request.body.reasoning).toEqual({ effort: "low" })
  })
})

describe("POST /v1/chat/completions with a Modelfile", () => {
  test("sends FROM and reasoning_effort", async () => {
    writeModelfile(
      "gpt-deep",
      "FROM gpt-test\nPARAMETER reasoning_effort minimal\n",
    )

    const response = await post("/v1/chat/completions", {
      model: "gpt-deep",
      messages: hello,
      reasoning_effort: "high",
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.body.model).toBe("gpt-test")
    // minimal isn't listed for gpt-test, so the nearest level it lists.
    expect(request.body.reasoning_effort).toBe("low")
  })

  test("replaces a client reasoning_effort but adds none when FROM lists no levels", async () => {
    writeModelfile(
      "flat-high",
      "FROM gpt-flat\nPARAMETER reasoning_effort high\n",
    )

    for (const effort of [undefined, "low"]) {
      sent = []
      const response = await post("/v1/chat/completions", {
        model: "flat-high",
        messages: hello,
        ...(effort ? { reasoning_effort: effort } : {}),
      })

      expect(response.status).toBe(200)
      const request = onlySent()
      expect(request.body.model).toBe("gpt-flat")
      expect(request.body.reasoning_effort).toBe(effort ? "high" : undefined)
    }
  })

  test("sends no reasoning_effort when neither side sets one", async () => {
    writeModelfile("gpt-plain", "FROM gpt-test\n")

    await post("/v1/chat/completions", { model: "gpt-plain", messages: hello })

    const request = onlySent()
    expect(request.body.model).toBe("gpt-test")
    expect("reasoning_effort" in request.body).toBe(false)
  })
})

describe("a Modelfile whose FROM isn't in the catalog", () => {
  const routes: Array<[string, Record<string, unknown>]> = [
    ["/v1/messages", { max_tokens: 64, messages: hello }],
    ["/v1/messages/count_tokens", { max_tokens: 64, messages: hello }],
    ["/v1/responses", { input: "hello" }],
    ["/v1/chat/completions", { messages: hello }],
  ]

  test.each(routes)(
    "%s answers 400 and names the Modelfile",
    async (route, rest) => {
      writeModelfile("ghost", "FROM no-such-model\n")

      const response = await post(route, { model: "ghost", ...rest })

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: {
          message: `Modelfile "ghost" (ghost.Modelfile) targets unavailable model "no-such-model".`,
          type: "invalid_request_error",
        },
      })
      expect(sent).toHaveLength(0)
    },
  )
})
