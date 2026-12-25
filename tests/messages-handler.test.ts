import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"

import type {
  AnthropicMessagesPayload,
  AnthropicTool,
} from "~/lib/models/anthropic-types"

const actualStateModule = {
  ...(await import("../src/lib/runtime-state/state")),
}
const actualConfigModule = { ...(await import("../src/lib/config/config")) }
const actualModelsModule = { ...(await import("../src/lib/models/models")) }
const actualRateLimitModule = {
  ...(await import("../src/lib/http/rate-limit")),
}
const actualUtilsModule = { ...(await import("../src/lib/platform/utils")) }
const actualApiFlowsModule = {
  ...(await import("../src/routes/messages/api-flows")),
}
const originalConfig = actualConfigModule.getConfig()

const state = {
  ...actualStateModule.state,
  manualApprove: false,
  verbose: false,
}

let messagesApiEnabled = true
type SelectedModel = {
  id: string
  supported_endpoints?: Array<string>
}

type FlowCallOptions = {
  requestId: string
  sessionId?: string
  subagentMarker?: unknown
  anthropicBetaHeader?: string
}

let selectedModel: SelectedModel | undefined

const findEndpointModel = mock((_: string) => selectedModel)
const handleWithMessagesApi = mock(
  (
    _c: unknown,
    _payload: AnthropicMessagesPayload,
    _options: FlowCallOptions,
  ) => new Response("messages"),
)
const handleWithResponsesApi = mock(
  (
    _c: unknown,
    _payload: AnthropicMessagesPayload,
    _options: FlowCallOptions,
  ) => new Response("responses"),
)
const handleWithChatCompletions = mock(
  (
    _c: unknown,
    _payload: AnthropicMessagesPayload,
    _options: FlowCallOptions,
  ) => new Response("chat"),
)

await mock.module("~/lib/runtime-state/state", () => ({
  ...actualStateModule,
  state,
}))
await mock.module("~/lib/http/rate-limit", () => ({
  ...actualRateLimitModule,
  checkRateLimit: async () => {},
}))
await mock.module("~/lib/config/config", () => ({
  ...actualConfigModule,
  getSmallModel: () => "small-model",
  isMessagesApiEnabled: () => messagesApiEnabled,
}))
await mock.module("~/lib/models/models", () => ({
  ...actualModelsModule,
  findEndpointModel,
}))
await mock.module("~/lib/platform/utils", () => ({
  ...actualUtilsModule,
}))
await mock.module("~/routes/messages/api-flows", () => ({
  handleWithMessagesApi,
  handleWithResponsesApi,
  handleWithChatCompletions,
  isNonStreaming: (response: unknown) =>
    Object.hasOwn(response as object, "choices"),
}))

const { handleCompletion } = await import("../src/routes/messages/handler")

const createApp = () => {
  const app = new Hono()
  app.post("/", handleCompletion)
  return app
}

const createPayload = (
  overrides: Partial<AnthropicMessagesPayload> = {},
): AnthropicMessagesPayload => ({
  model: "original-model",
  max_tokens: 128,
  messages: [{ role: "user", content: "hello" }],
  ...overrides,
})

beforeEach(() => {
  actualConfigModule.writeConfig({ modelMappings: [] })
  state.manualApprove = false
  state.verbose = false
  messagesApiEnabled = true
  selectedModel = undefined

  findEndpointModel.mockClear()
  handleWithMessagesApi.mockClear()
  handleWithResponsesApi.mockClear()
  handleWithChatCompletions.mockClear()
})

// The shared orchestration harness keeps all flow-spy assertions in one scope.
// eslint-disable-next-line max-lines-per-function
describe("messages handler orchestration", () => {
  test("removes executeCode and rewrites getDiagnostics before forwarding tools", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(
        createPayload({
          tools: [
            {
              name: "mcp__ide__executeCode",
              description: "Execute code in VS Code",
              input_schema: { type: "object" },
            },
            {
              name: "mcp__ide__getDiagnostics",
              description: "Old description",
              input_schema: { type: "object" },
            },
            {
              name: "keep_me",
              description: "Keep me",
              input_schema: { type: "object" },
            },
          ],
        }),
      ),
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("messages")

    const [, forwardedPayload] = handleWithMessagesApi.mock.calls[0]
    expect(forwardedPayload.tools).toEqual([
      {
        name: "mcp__ide__getDiagnostics",
        description:
          "Get language diagnostics from VS Code. Returns errors, warnings, information, and hints for files in the workspace.",
        input_schema: { type: "object" },
      },
      {
        name: "keep_me",
        description: "Keep me",
        input_schema: { type: "object" },
      },
    ])
  })

  test("delegates to the Messages API flow when the model supports /v1/messages", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload()),
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("messages")
    expect(handleWithMessagesApi).toHaveBeenCalledTimes(1)
    expect(handleWithResponsesApi).not.toHaveBeenCalled()
    expect(handleWithChatCompletions).not.toHaveBeenCalled()

    const [, forwardedPayload] = handleWithMessagesApi.mock.calls[0]
    expect(forwardedPayload.model).toBe("messages-model")
  })

  test("reverses the inbound ID before mapping and variant selection", async () => {
    const previousModels = state.models
    selectedModel = {
      id: "responses-model",
      supported_endpoints: ["/responses"],
    }
    state.models = {
      object: "list",
      data: [
        {
          id: "responses-model",
          model_picker_enabled: true,
          supported_endpoints: ["/responses"],
        },
      ],
    } as typeof state.models
    actualConfigModule.writeConfig({
      modelMappings: [
        {
          match: { type: "exact", value: "claude-opus-4.6" },
          target: "responses-model",
        },
      ],
    })

    try {
      const response = await createApp().request("/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          createPayload({ model: "claude-opus-4-6-20260301" }),
        ),
      })

      expect(response.status).toBe(200)
      expect(await response.text()).toBe("responses")
      expect(findEndpointModel).toHaveBeenCalledWith("responses-model")
      const [, forwardedPayload] = handleWithResponsesApi.mock.calls[0]
      expect(forwardedPayload.model).toBe("responses-model")
    } finally {
      Object.assign(state, { models: previousModels })
    }
  })

  test.each([
    ["claude-haiku-4-5-20251001", "haikuModel"],
    ["claude-sonnet-4-5-20250929", "sonnetModel"],
  ] as const)(
    "resolves %s for a generic Messages caller while Claude Code routing is off",
    async (requestedModel, configKey) => {
      const previousModels = state.models
      const target = `gpt-${configKey}`
      selectedModel = {
        id: target,
        supported_endpoints: ["/responses"],
      }
      state.models = {
        object: "list",
        data: [
          {
            id: target,
            name: target,
            object: "model",
            version: "1",
            vendor: "openai",
            model_picker_enabled: true,
            preview: false,
            supported_endpoints: ["/responses"],
            capabilities: {
              family: target,
              object: "model_capabilities",
              tokenizer: "o200k_base",
              type: "chat",
              limits: {},
              supports: { tool_calls: true, streaming: true },
            },
          },
        ],
      }
      actualConfigModule.writeConfig({
        modelMappings: [],
        anthropicMessages: { [configKey]: target },
        apps: { claudeCode: { enabled: false } },
      })

      try {
        const response = await createApp().request("/", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "user-agent": "generic-anthropic-client/1.0",
          },
          body: JSON.stringify(createPayload({ model: requestedModel })),
        })

        expect(response.status).toBe(200)
        expect(await response.text()).toBe("responses")
        expect(findEndpointModel).toHaveBeenCalledWith(target)
        const [, forwardedPayload] = handleWithResponsesApi.mock.calls[0]
        expect(forwardedPayload.model).toBe(target)
      } finally {
        Object.assign(state, { models: previousModels })
      }
    },
  )

  test("strips unsupported top-level diagnostics before forwarding", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...createPayload({
          metadata: { user_id: "session-id" },
        }),
        diagnostics: {
          client: "claude-code",
          enabled: true,
        },
      }),
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("messages")

    const [, forwardedPayload] = handleWithMessagesApi.mock.calls[0]
    expect(Object.hasOwn(forwardedPayload, "diagnostics")).toBe(false)
    expect(forwardedPayload.metadata).toEqual({ user_id: "session-id" })
  })

  test("delegates to the Responses API flow when the model supports /responses", async () => {
    selectedModel = {
      id: "responses-model",
      supported_endpoints: ["/responses"],
    }

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload()),
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("responses")
    expect(handleWithMessagesApi).not.toHaveBeenCalled()
    expect(handleWithResponsesApi).toHaveBeenCalledTimes(1)
    expect(handleWithChatCompletions).not.toHaveBeenCalled()
  })

  test("falls back to the Chat Completions flow when no endpoint matches", async () => {
    selectedModel = {
      id: "chat-model",
      supported_endpoints: [],
    }

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload()),
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("chat")
    expect(handleWithMessagesApi).not.toHaveBeenCalled()
    expect(handleWithResponsesApi).not.toHaveBeenCalled()
    expect(handleWithChatCompletions).toHaveBeenCalledTimes(1)
  })

  test("the request spine names the flow it chose", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spine-route-"))
    const file = path.join(dir, "spine.jsonl")
    process.env.MAXIMAL_SPINE = file
    try {
      const cases: Array<[Array<string>, string]> = [
        [["/v1/messages"], "messages-api"],
        [["/responses"], "responses-api"],
        [[], "chat-completions"],
      ]
      for (const [supported, flow] of cases) {
        selectedModel = { id: `${flow}-model`, supported_endpoints: supported }
        await createApp().request("/", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(createPayload()),
        })
      }
      const flows = fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) =>
          z
            .object({
              kind: z.string(),
              data: z.object({ flow: z.string() }).optional(),
            })
            .parse(JSON.parse(line)),
        )
        .filter((event) => event.kind === "route")
        .map((event) => event.data?.flow)
      expect(flows).toEqual([
        "messages-api",
        "responses-api",
        "chat-completions",
      ])
    } finally {
      delete process.env.MAXIMAL_SPINE
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test("does not downgrade a non-warmup no-tool request", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const payload = createPayload({
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: '<system-reminder>__SUBAGENT_MARKER__{"session_id":"sub-session","agent_id":"agent-1","agent_type":"Explore"}</system-reminder>',
            },
            {
              type: "text",
              text: "hello",
            },
          ],
        },
      ],
    })

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-beta": "warmup-beta",
        "x-session-id": "session-123",
      },
      body: JSON.stringify(payload),
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toBe("messages")
    // Regression for B3: the broad small-model downgrade no longer fires on
    // non-warmup no-tool turns; the requested model is preserved.
    expect(findEndpointModel).toHaveBeenCalledWith("original-model")
    expect(findEndpointModel).not.toHaveBeenCalledWith("small-model")

    const expectedSessionId = actualUtilsModule.getUUID("session-123")
    const expectedRequestId = actualUtilsModule.generateRequestIdFromPayload(
      payload,
      expectedSessionId,
    )

    const options = handleWithMessagesApi.mock.calls[0][2]
    expect(options.requestId).toBe(expectedRequestId)
    expect(options.sessionId).toBe(expectedSessionId)
    expect(options.subagentMarker).toEqual({
      session_id: "sub-session",
      agent_id: "agent-1",
      agent_type: "Explore",
    })
    expect(options.anthropicBetaHeader).toBe("warmup-beta")
  })
})

describe("Claude Code provider-tool compatibility", () => {
  test("omits the unsupported advisor tool for Claude Code gateway requests", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const advisorTool = {
      type: "advisor_20260301",
      name: "advisor",
      model: "claude-opus-5",
    } as unknown as AnthropicTool
    const customTool: AnthropicTool = {
      name: "read_file",
      description: "Read a file",
      input_schema: { type: "object" },
    }

    const response = await createApp().request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "claude-cli/2.1.278 (external, cli)",
      },
      body: JSON.stringify(createPayload({ tools: [advisorTool, customTool] })),
    })

    expect(response.status).toBe(200)
    const [, forwardedPayload] = handleWithMessagesApi.mock.calls[0]
    expect(forwardedPayload.tools).toEqual([customTool])
  })

  test("preserves advisor semantics for non-Claude-Code API clients", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const advisorTool = {
      type: "advisor_20260301",
      name: "advisor",
      model: "claude-opus-5",
    } as unknown as AnthropicTool

    const response = await createApp().request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": "anthropic/typescript 0.70",
      },
      body: JSON.stringify(createPayload({ tools: [advisorTool] })),
    })

    expect(response.status).toBe(200)
    const [, forwardedPayload] = handleWithMessagesApi.mock.calls[0]
    expect(forwardedPayload.tools).toEqual([advisorTool])
  })
})

describe("warmup short-circuit", () => {
  test("short-circuits a genuine warmup request without an upstream call", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }

    const app = createApp()
    const response = await app.request("/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "anthropic-beta": "warmup-beta",
      },
      body: JSON.stringify(
        createPayload({
          messages: [{ role: "user", content: "Warmup" }],
        }),
      ),
    })

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      type: string
      content: Array<{ type: string; text: string }>
    }
    expect(body.type).toBe("message")
    expect(body.content).toEqual([{ type: "text", text: "OK" }])

    // No flow was dispatched — the response is canned locally.
    expect(handleWithMessagesApi).not.toHaveBeenCalled()
    expect(handleWithResponsesApi).not.toHaveBeenCalled()
    expect(handleWithChatCompletions).not.toHaveBeenCalled()
  })
})

// Restore real modules so their mocks don't bleed into other test files
// that share this Bun worker (e.g. find-endpoint-model.test.ts). Awaited so
// the restore actually lands before a later file's static imports resolve
// (Bun keeps module mocks for the whole process; an unawaited restore never
// lands).
afterAll(async () => {
  actualConfigModule.writeConfig(originalConfig)
  await mock.module("~/lib/runtime-state/state", () => actualStateModule)
  await mock.module("~/lib/models/models", () => actualModelsModule)
  await mock.module("~/lib/http/rate-limit", () => actualRateLimitModule)
  await mock.module("~/lib/config/config", () => actualConfigModule)
  await mock.module("~/lib/platform/utils", () => actualUtilsModule)
  await mock.module("~/routes/messages/api-flows", () => actualApiFlowsModule)
})

// An Anthropic `file` image source names an upload on Anthropic's Files API,
// which no upstream behind a translated transport can read. The handler
// refuses it with a plain 400 before a hold is taken or a stream starts. Native
// Messages forwards the block untouched, so it is not refused there.
const FILE_SOURCE = { type: "file", file_id: "file_abc" }
const URL_SOURCE = { type: "url", url: "https://example.com/shot.png" }

const withImage = (source: unknown, extra: object = {}) =>
  createPayload({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "what is this?" },
          { type: "image", source },
        ],
      },
    ],
    ...extra,
  } as Partial<AnthropicMessagesPayload>)

const postPayload = (body: unknown) =>
  createApp().request("/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

const expectFileRefused = async (response: Response) => {
  expect(response.status).toBe(400)
  const body = (await response.json()) as {
    type: string
    error: { type: string; message: string }
  }
  expect(body.type).toBe("error")
  expect(body.error.type).toBe("invalid_request_error")
  expect(body.error.message).toContain("file_abc")
  expect(handleWithMessagesApi).not.toHaveBeenCalled()
  expect(handleWithResponsesApi).not.toHaveBeenCalled()
  expect(handleWithChatCompletions).not.toHaveBeenCalled()
}

describe("Anthropic file image sources", () => {
  test("refuses a file source on the Responses transport", async () => {
    selectedModel = {
      id: "responses-model",
      supported_endpoints: ["/responses"],
    }
    await expectFileRefused(await postPayload(withImage(FILE_SOURCE)))
  })

  test("refuses a file source on the Chat Completions transport", async () => {
    selectedModel = { id: "chat-model", supported_endpoints: [] }
    await expectFileRefused(await postPayload(withImage(FILE_SOURCE)))
  })

  test("refuses a file source inside a tool result", async () => {
    selectedModel = {
      id: "responses-model",
      supported_endpoints: ["/responses"],
    }
    const body = createPayload({
      messages: [
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_1", name: "screenshot", input: {} },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "call_1",
              content: [{ type: "image", source: FILE_SOURCE }],
            },
          ],
        },
      ],
    } as Partial<AnthropicMessagesPayload>)
    await expectFileRefused(await postPayload(body))
  })

  test("refuses it before the server-tool loop starts", async () => {
    selectedModel = { id: "chat-model", supported_endpoints: [] }
    await expectFileRefused(
      await postPayload(
        withImage(FILE_SOURCE, {
          tools: [{ type: "web_search_20250305", name: "web_search" }],
        }),
      ),
    )
  })

  test("forwards a file source untouched on native Messages", async () => {
    selectedModel = {
      id: "messages-model",
      supported_endpoints: ["/v1/messages"],
    }
    const response = await postPayload(withImage(FILE_SOURCE))
    expect(response.status).toBe(200)
    expect(handleWithMessagesApi).toHaveBeenCalledTimes(1)
  })

  test("does not refuse a url source on a translated transport", async () => {
    selectedModel = {
      id: "responses-model",
      supported_endpoints: ["/responses"],
    }
    const response = await postPayload(withImage(URL_SOURCE))
    expect(response.status).toBe(200)
    expect(handleWithResponsesApi).toHaveBeenCalledTimes(1)
  })
})
