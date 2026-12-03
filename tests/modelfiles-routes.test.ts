/* eslint-disable max-lines -- every inference route driven through one shared Modelfile harness */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from "bun:test"
import consola from "consola"
import { Hono } from "hono"
import fs from "node:fs"
import path from "node:path"

import { __resetBudgetServiceForTests } from "~/lib/budget/runtime"
import { getConfig, writeConfig } from "~/lib/config/config"
import { traceIdMiddleware } from "~/lib/http/trace"
import { __resetRefusedSettingsForTests } from "~/lib/models/modelfile-apply"
import { __setContextLookupForTests } from "~/lib/models/modelfile-context"
import {
  __setModelfileRegistryForTests,
  createModelfileRegistry,
} from "~/lib/models/modelfiles"
import { PATHS } from "~/lib/platform/paths"
import { setModels, state } from "~/lib/runtime-state/state"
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

/** `model` with these context limits instead of the default prompt limit. */
function withLimits(
  model: ReturnType<typeof catalogModel>,
  limits: Record<string, number>,
): ReturnType<typeof catalogModel> {
  return {
    ...model,
    capabilities: {
      ...model.capabilities,
      limits: { max_output_tokens: 1000, ...limits },
    },
  } as ReturnType<typeof catalogModel>
}

const MESSAGES = ["/v1/messages"]
const OPENAI = ["/responses", "/chat/completions"]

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
      catalogModel("gpt-max", OPENAI, {
        reasoning_effort: [...LMH, "xhigh", "max"],
      }),
      withLimits(catalogModel("claude-ctx", MESSAGES, {}), {
        max_context_window_tokens: 200_000,
      }),
      withLimits(catalogModel("claude-ctx-1m", MESSAGES, {}), {
        max_context_window_tokens: 1_000_000,
      }),
      withLimits(catalogModel("claude-blank", MESSAGES, {}), {}),
      withLimits(catalogModel("gpt-blank", OPENAI, {}), {}),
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
  hono.use(traceIdMiddleware)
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

// The providers asked when the catalog leaves a context window blank.
let refreshCatalog: ReturnType<typeof mock<() => Promise<void>>>
let anthropicWindow: ReturnType<
  typeof mock<(id: string) => Promise<number | undefined>>
>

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
  refreshCatalog = mock(() => Promise.resolve())
  anthropicWindow = mock(() => Promise.resolve(undefined))
  __setContextLookupForTests({ refreshCatalog, anthropicWindow })
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise.resolve(upstream(input, init))) as unknown as typeof fetch
})

afterEach(async () => {
  __resetRefusedSettingsForTests()
  __setContextLookupForTests(undefined)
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

describe("reasoning_effort max", () => {
  test("/v1/messages sends max to a Claude model that lists it", async () => {
    state.models?.data.push(
      catalogModel("claude-max", MESSAGES, {
        adaptive_thinking: true,
        reasoning_effort: [...LMH, "xhigh", "max"],
      }),
    )
    writeModelfile(
      "opus-max",
      "FROM claude-max\nPARAMETER reasoning_effort max\n",
    )

    const response = await post("/v1/messages", {
      model: "opus-max",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(onlySent().body.output_config).toEqual({ effort: "max" })
  })

  test("/v1/messages moves max to the highest level the model lists", async () => {
    writeModelfile(
      "opus-max",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort max\n",
    )

    await post("/v1/messages", {
      model: "opus-max",
      max_tokens: 64,
      messages: hello,
    })

    const request = onlySent()
    expect(request.body.model).toBe("claude-opus-5.5")
    expect(request.body.output_config).toEqual({ effort: "high" })
  })

  test("/v1/responses sends max to a model that lists it", async () => {
    writeModelfile("gpt-top", "FROM gpt-max\nPARAMETER reasoning_effort max\n")

    await post("/v1/responses", {
      model: "gpt-top",
      input: "hello",
      reasoning: { effort: "low" },
    })

    expect(onlySent().body.reasoning).toEqual({ effort: "max" })
  })

  test("/v1/chat/completions sends max to a model that lists it", async () => {
    writeModelfile("gpt-top", "FROM gpt-max\nPARAMETER reasoning_effort max\n")

    await post("/v1/chat/completions", { model: "gpt-top", messages: hello })

    expect(onlySent().body.reasoning_effort).toBe("max")
  })

  test("/v1/chat/completions sends xhigh for max when the model lists no levels", async () => {
    writeModelfile(
      "flat-top",
      "FROM gpt-flat\nPARAMETER reasoning_effort max\n",
    )

    await post("/v1/chat/completions", {
      model: "flat-top",
      messages: hello,
      reasoning_effort: "low",
    })

    expect(onlySent().body.reasoning_effort).toBe("xhigh")
  })
})

describe("a Modelfile with num_ctx", () => {
  test("keeps FROM when its window is large enough", async () => {
    writeModelfile("ctx-small", "FROM claude-ctx\nPARAMETER num_ctx 200k\n")

    const response = await post("/v1/messages", {
      model: "ctx-small",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(onlySent().body.model).toBe("claude-ctx")
  })

  test("moves to the long-context variant when FROM's window is too small", async () => {
    writeModelfile("ctx-1m", "FROM claude-ctx\nPARAMETER num_ctx 1m\n")

    const response = await post("/v1/messages", {
      model: "ctx-1m",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(onlySent().body.model).toBe("claude-ctx-1m")
    expect(refreshCatalog).not.toHaveBeenCalled()
  })

  test("answers 400 when no model can hold it", async () => {
    writeModelfile("ctx-2m", "FROM claude-ctx\nPARAMETER num_ctx 2m\n")

    const response = await post("/v1/messages", {
      model: "ctx-2m",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: {
        message:
          'Modelfile "ctx-2m" (ctx-2m.Modelfile) asks for a 2,000,000-token context window, but "claude-ctx" has at most 1,000,000 tokens.',
        type: "invalid_request_error",
      },
    })
    expect(sent).toHaveLength(0)
  })

  test("asks Copilot's list again, then the provider, when the window is blank", async () => {
    anthropicWindow.mockImplementation(() => Promise.resolve(1_000_000))
    writeModelfile("blank-1m", "FROM claude-blank\nPARAMETER num_ctx 1m\n")

    const response = await post("/v1/messages", {
      model: "blank-1m",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(refreshCatalog).toHaveBeenCalledTimes(1)
    expect(anthropicWindow).toHaveBeenCalledWith("claude-blank")
    expect(onlySent().body.model).toBe("claude-blank")
  })

  test("uses a window the refreshed list now states", async () => {
    refreshCatalog.mockImplementation(() => {
      const blank = state.models?.data.find((m) => m.id === "gpt-blank")
      if (blank) blank.capabilities.limits.max_context_window_tokens = 400_000
      return Promise.resolve()
    })
    writeModelfile("blank-400k", "FROM gpt-blank\nPARAMETER num_ctx 400k\n")

    const response = await post("/v1/responses", {
      model: "blank-400k",
      input: "hello",
    })

    expect(response.status).toBe(200)
    expect(anthropicWindow).not.toHaveBeenCalled()
    expect(onlySent().body.model).toBe("gpt-blank")
  })

  test("prefers FROM over a known variant once a provider gives FROM's window", async () => {
    state.models?.data.push(
      withLimits(catalogModel("claude-blank-1m", MESSAGES, {}), {
        max_context_window_tokens: 1_000_000,
      }),
    )
    anthropicWindow.mockImplementation(() => Promise.resolve(300_000))
    writeModelfile("blank-200k", "FROM claude-blank\nPARAMETER num_ctx 200k\n")

    await post("/v1/messages", {
      model: "blank-200k",
      max_tokens: 64,
      messages: hello,
    })

    expect(anthropicWindow).toHaveBeenCalledWith("claude-blank")
    expect(onlySent().body.model).toBe("claude-blank")
  })

  test("count_tokens asks Anthropic about FROM, not the variant num_ctx picked", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key"
    writeModelfile("ctx-1m", "FROM claude-ctx\nPARAMETER num_ctx 1m\n")

    const response = await post("/v1/messages/count_tokens", {
      model: "ctx-1m",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    const request = onlySent()
    expect(request.url).toBe(
      "https://api.anthropic.com/v1/messages/count_tokens",
    )
    expect(request.body.model).toBe("claude-ctx")
  })

  const routes: Array<[string, Record<string, unknown>]> = [
    ["/v1/messages/count_tokens", { max_tokens: 64, messages: hello }],
    ["/v1/responses", { input: "hello" }],
    ["/v1/chat/completions", { messages: hello }],
  ]

  test.each(routes)(
    "%s answers 400 with the reason when no source knows the window",
    async (route, rest) => {
      writeModelfile("blank-1m", "FROM gpt-blank\nPARAMETER num_ctx 1m\n")

      const response = await post(route, { model: "blank-1m", ...rest })

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        error: {
          message:
            'Modelfile "blank-1m" (blank-1m.Modelfile) asks for a 1,000,000-token context window, but neither Copilot nor the model\'s provider says how large the context window of "gpt-blank" is.',
          type: "invalid_request_error",
        },
      })
      expect(refreshCatalog).toHaveBeenCalledTimes(1)
      expect(anthropicWindow).toHaveBeenCalledWith("gpt-blank")
      expect(sent).toHaveLength(0)
    },
  )
})

describe("num_ctx against Copilot's prompt limit", () => {
  beforeEach(() => {
    state.models?.data.push(
      withLimits(catalogModel("claude-big", MESSAGES, {}), {
        max_context_window_tokens: 1_000_000,
        max_prompt_tokens: 936_000,
      }),
    )
  })

  test("answers 400 when the prompt limit is below num_ctx, though the window isn't", async () => {
    writeModelfile("big-1m", "FROM claude-big\nPARAMETER num_ctx 1m\n")

    const response = await post("/v1/messages", {
      model: "big-1m",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(400)
    expect(
      ((await response.json()) as { error: { message: string } }).error.message,
    ).toBe(
      'Modelfile "big-1m" (big-1m.Modelfile) asks for a 1,000,000-token context window, but "claude-big" has at most 936,000 tokens.',
    )
    expect(sent).toHaveLength(0)
  })

  test("serves a num_ctx up to the prompt limit", async () => {
    writeModelfile("big-936k", "FROM claude-big\nPARAMETER num_ctx 936k\n")

    const response = await post("/v1/messages", {
      model: "big-936k",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(onlySent().body.model).toBe("claude-big")
  })
})

describe("a Modelfile that doesn't parse", () => {
  test("answers 400 with the parse error instead of passing the name upstream", async () => {
    writeModelfile("broken", "FROM claude-opus-5.5\nBANANA x\n")

    const response = await post("/v1/messages", {
      model: "broken",
      max_tokens: 64,
      messages: hello,
    })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: {
        message:
          "Modelfile \"broken\" (broken.Modelfile) can't be used: BANANA isn't a Modelfile instruction (line 2).",
        type: "invalid_request_error",
      },
    })
    expect(sent).toHaveLength(0)
  })
})

describe("ALIAS", () => {
  test("stands in for a real model id the client sends", async () => {
    writeModelfile(
      "opus",
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort high\nALIAS claude-opus-5.5\n",
    )

    for (const model of ["claude-opus-5.5", "claude-opus-5-5-20260301"]) {
      sent = []
      const response = await post("/v1/messages", {
        model,
        max_tokens: 64,
        messages: hello,
        output_config: { effort: "low" },
      })
      expect(response.status).toBe(200)
      const request = onlySent()
      expect(request.body.model).toBe("claude-opus-5.5")
      expect(request.body.output_config).toEqual({ effort: "high" })
    }
  })

  test("adds a name on the OpenAI routes", async () => {
    writeModelfile("gpt", "FROM gpt-test\nALIAS gpt-4o\n")

    const response = await post("/v1/chat/completions", {
      model: "gpt-4o",
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(onlySent().body.model).toBe("gpt-test")
  })
})

describe("the rest of a Modelfile's settings", () => {
  const FULL = [
    "FROM claude-ctx",
    "SYSTEM Be terse.",
    "MESSAGE user Example question",
    "MESSAGE assistant Example answer",
    "PARAMETER num_predict 300",
    "PARAMETER temperature 0.4",
    "PARAMETER top_k 20",
    "PARAMETER seed 7",
    'PARAMETER stop "END"',
  ].join("\n")

  test("/v1/messages: system first, example turns first, settings applied, seed off", async () => {
    writeModelfile("full", FULL)

    await post("/v1/messages", {
      model: "full",
      max_tokens: 64,
      system: "Client system.",
      messages: hello,
      temperature: 1,
    })

    const body = onlySent().body
    expect(body.system).toBe("Be terse.\n\nClient system.")
    expect(body.messages).toEqual([
      { role: "user", content: "Example question" },
      { role: "assistant", content: "Example answer" },
      { role: "user", content: "hello" },
    ])
    expect(body.max_tokens).toBe(300)
    expect(body.temperature).toBe(0.4)
    expect(body.top_k).toBe(20)
    expect(body.stop_sequences).toEqual(["END"])
    expect("seed" in body).toBe(false)
  })

  test("/v1/messages to a model that takes no sampling settings removes them, the client's too", async () => {
    writeModelfile("warm", "FROM claude-opus-5.5\nPARAMETER temperature 0.4\n")

    await post("/v1/messages", {
      model: "warm",
      max_tokens: 64,
      messages: hello,
      temperature: 0.9,
    })

    expect("temperature" in onlySent().body).toBe(false)
  })

  test("leaves a setting the Modelfile doesn't set as the client sent it", async () => {
    writeModelfile("plain", "FROM claude-ctx\nSYSTEM Hi.\n")

    await post("/v1/messages", {
      model: "plain",
      max_tokens: 64,
      messages: hello,
      temperature: 0.9,
    })

    expect(onlySent().body.temperature).toBe(0.9)
  })

  test("clamps num_predict to the model's output limit", async () => {
    writeModelfile("long", "FROM claude-ctx\nPARAMETER num_predict 5000\n")

    await post("/v1/messages", {
      model: "long",
      max_tokens: 64,
      messages: hello,
    })

    expect(onlySent().body.max_tokens).toBe(1000)
  })

  test("/v1/responses: instructions first, turns before the input, top_k and stop off", async () => {
    writeModelfile("resp", FULL.replace("FROM claude-ctx", "FROM gpt-test"))

    await post("/v1/responses", {
      model: "resp",
      input: "hello",
      instructions: "Client says.",
    })

    const body = onlySent().body
    expect(body.instructions).toBe("Be terse.\n\nClient says.")
    expect(body.input).toEqual([
      { role: "user", content: "Example question" },
      { role: "assistant", content: "Example answer" },
      { role: "user", content: "hello" },
    ])
    expect(body.max_output_tokens).toBe(300)
    expect(body.temperature).toBe(0.4)
    expect("top_k" in body).toBe(false)
    expect("stop" in body).toBe(false)
  })

  test("/v1/chat/completions: system before the client's, turns after it, seed and stop applied", async () => {
    writeModelfile("chat", FULL.replace("FROM claude-ctx", "FROM gpt-test"))

    await post("/v1/chat/completions", {
      model: "chat",
      messages: [
        { role: "system", content: "Client system." },
        { role: "user", content: "hello" },
      ],
    })

    const body = onlySent().body
    expect(body.messages).toEqual([
      { role: "system", content: "Be terse." },
      { role: "system", content: "Client system." },
      { role: "user", content: "Example question" },
      { role: "assistant", content: "Example answer" },
      { role: "user", content: "hello" },
    ])
    expect(body.max_tokens).toBe(300)
    expect(body.seed).toBe(7)
    expect(body.stop).toEqual(["END"])
    expect("top_k" in body).toBe(false)
  })
})

/** An upstream that rejects any request carrying `field`, as a model
 *  that refuses a sampling setting does. */
function refusing(field: string, retryOk = true) {
  let calls = 0
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls += 1
    const body = JSON.parse(
      (init?.body as string | undefined) ?? "{}",
    ) as Record<string, unknown>
    if (field in body || (calls > 1 && !retryOk)) {
      sent.push({
        url: input instanceof Request ? input.url : input.toString(),
        body,
      })
      return Promise.resolve(
        new Response(
          JSON.stringify({
            error: { message: `${field} is not supported for this model` },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
      )
    }
    return Promise.resolve(upstream(input, init))
  }) as unknown as typeof fetch
}

describe("a sampling setting the model refuses", () => {
  test("is dropped, retried once, and off for later requests", async () => {
    refusing("temperature")
    writeModelfile("cool", "FROM gpt-test\nPARAMETER temperature 0.2\n")

    const first = await post("/v1/chat/completions", {
      model: "cool",
      messages: hello,
    })
    expect(first.status).toBe(200)
    expect(sent).toHaveLength(2)
    expect(sent[1]?.body.temperature).toBeUndefined()

    sent = []
    const second = await post("/v1/chat/completions", {
      model: "cool",
      messages: hello,
      temperature: 0.8,
    })
    expect(second.status).toBe(200)
    expect(sent).toHaveLength(1)
    expect("temperature" in (sent[0]?.body ?? {})).toBe(false)
  })

  test("keeps the first error when the retry fails too, and learns nothing", async () => {
    refusing("temperature", false)
    writeModelfile("cool", "FROM gpt-test\nPARAMETER temperature 0.2\n")

    const response = await post("/v1/chat/completions", {
      model: "cool",
      messages: hello,
    })
    expect(response.status).toBe(400)

    sent = []
    ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
      input: string | URL | Request,
      init?: RequestInit,
    ) => Promise.resolve(upstream(input, init))) as unknown as typeof fetch
    await post("/v1/chat/completions", { model: "cool", messages: hello })
    expect(onlySent().body.temperature).toBe(0.2)
  })

  test("isn't retried for a request that doesn't go through a Modelfile", async () => {
    refusing("temperature")

    const response = await post("/v1/chat/completions", {
      model: "gpt-test",
      messages: hello,
      temperature: 0.5,
    })

    expect(response.status).toBe(400)
    expect(sent).toHaveLength(1)
  })

  test("is forgotten when Copilot's model list is replaced", async () => {
    refusing("temperature")
    writeModelfile("cool", "FROM gpt-test\nPARAMETER temperature 0.2\n")
    await post("/v1/chat/completions", { model: "cool", messages: hello })

    setModels({ ...(state.models ?? { object: "list", data: [] }) })
    sent = []
    ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
      input: string | URL | Request,
      init?: RequestInit,
    ) => Promise.resolve(upstream(input, init))) as unknown as typeof fetch
    await post("/v1/chat/completions", { model: "cool", messages: hello })
    expect(onlySent().body.temperature).toBe(0.2)
  })
})

describe("on_unsupported", () => {
  const TOP_K = "FROM gpt-test\nPARAMETER top_k 20\nPARAMETER temperature 0.3\n"

  test("warn (the default) sends without the setting and says so in a header", async () => {
    writeModelfile("k", TOP_K)

    const response = await post("/v1/responses", { model: "k", input: "hello" })

    expect(response.status).toBe(200)
    expect("top_k" in onlySent().body).toBe(false)
    expect(onlySent().body.temperature).toBe(0.3)
    expect(response.headers.get("Maximal-Modelfile-Warning")).toBe(
      "top_k is off (this route has no such field for the model)",
    )
  })

  test("drop sends without the setting and says nothing", async () => {
    writeModelfile("k", `${TOP_K}PARAMETER on_unsupported drop\n`)

    const response = await post("/v1/responses", { model: "k", input: "hello" })

    expect(response.status).toBe(200)
    expect("top_k" in onlySent().body).toBe(false)
    expect(response.headers.get("Maximal-Modelfile-Warning")).toBeNull()
  })

  test("error answers 400 naming the setting, the model and the fix", async () => {
    writeModelfile("k", `${TOP_K}PARAMETER on_unsupported error\n`)

    const response = await post("/v1/responses", { model: "k", input: "hello" })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: {
        message:
          'Modelfile "k" (k.Modelfile) can\'t be applied as written to gpt-test on /responses: top_k is off (this route has no such field for the model). Remove those settings, or set PARAMETER on_unsupported to warn or drop.',
        type: "invalid_request_error",
      },
    })
    expect(sent).toHaveLength(0)
  })

  test("error passes a model's refusal through without retrying", async () => {
    refusing("temperature")
    writeModelfile(
      "cool",
      "FROM gpt-test\nPARAMETER temperature 0.2\nPARAMETER on_unsupported error\n",
    )

    const response = await post("/v1/chat/completions", {
      model: "cool",
      messages: hello,
    })

    expect(response.status).toBe(400)
    expect(sent).toHaveLength(1)
  })

  test("warn reports a refused setting in the header of the retried response", async () => {
    refusing("temperature")
    writeModelfile("cool", "FROM gpt-test\nPARAMETER temperature 0.2\n")

    const response = await post("/v1/chat/completions", {
      model: "cool",
      messages: hello,
    })

    expect(response.status).toBe(200)
    expect(response.headers.get("Maximal-Modelfile-Warning")).toBe(
      "gpt-test refused temperature; sent without it, and switched off from now on",
    )
  })
})

describe("review fixes for settings", () => {
  test("a field only the client sent is never retried or learned", async () => {
    refusing("temperature")
    writeModelfile("plain", "FROM gpt-test\nPARAMETER top_p 0.5\n")

    const response = await post("/v1/chat/completions", {
      model: "plain",
      messages: hello,
      temperature: 1.5,
    })

    expect(response.status).toBe(400)
    expect(sent).toHaveLength(1)
  })

  test("on Claude, the file's top_p wins over the client's temperature", async () => {
    writeModelfile("nucleus", "FROM claude-ctx\nPARAMETER top_p 0.5\n")

    await post("/v1/messages", {
      model: "nucleus",
      max_tokens: 64,
      messages: hello,
      temperature: 1,
    })

    const body = onlySent().body
    expect(body.top_p).toBe(0.5)
    expect("temperature" in body).toBe(false)
  })

  test("a thinking budget is lowered to fit num_predict", async () => {
    writeModelfile("short", "FROM claude-ctx\nPARAMETER num_predict 800\n")

    const response = await post("/v1/messages", {
      model: "short",
      max_tokens: 32_000,
      messages: hello,
      thinking: { type: "enabled", budget_tokens: 31_999 },
    })

    const body = onlySent().body
    expect(body.max_tokens).toBe(1025)
    expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 1024 })
    expect(response.headers.get("Maximal-Modelfile-Warning")).toBe(
      "the thinking budget is lowered to 1024 to fit num_predict",
    )
  })

  test("count_tokens counts the Modelfile's SYSTEM and example turns", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key"
    writeModelfile(
      "sys",
      "FROM claude-ctx\nSYSTEM Be terse.\nMESSAGE user Example\n",
    )

    await post("/v1/messages/count_tokens", {
      model: "sys",
      max_tokens: 64,
      messages: hello,
    })

    const body = onlySent().body
    expect(body.system).toBe("Be terse.")
    expect((body.messages as Array<unknown>)[0]).toEqual({
      role: "user",
      content: "Example",
    })
  })
})

/** A Messages request from client session `sessionId`. */
async function ask(model: string, sessionId: string): Promise<Response> {
  return await app().request("/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-session-id": sessionId,
    },
    body: JSON.stringify({ model, max_tokens: 64, messages: hello }),
  })
}

describe("rereading the folder at natural moments", () => {
  beforeEach(() => {
    // A registry that never rereads by itself, as when the folder can't be
    // watched: only the moments below pick up a change.
    __setModelfileRegistryForTests(
      createModelfileRegistry({ dir: modelfileDir, minRescanMs: Infinity }),
    )
  })

  test("a new client session picks up a file added since", async () => {
    expect((await ask("claude-opus-5.5", "first")).status).toBe(200)
    writeModelfile("late", "FROM claude-opus-5.5\n")

    // The same session hasn't reread: the name goes upstream unresolved.
    sent = []
    await ask("late", "first")
    expect(onlySent().body.model).toBe("late")
    sent = []
    const response = await ask("late", "second")
    expect(response.status).toBe(200)
    expect(onlySent().body.model).toBe("claude-opus-5.5")
  })
})
