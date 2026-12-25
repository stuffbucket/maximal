import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import consola from "consola"
import { Hono } from "hono"

import {
  __resetBudgetServiceForTests,
  getBudgetService,
} from "~/lib/budget/runtime"
import { getConfig, writeConfig } from "~/lib/config/config"
import { state } from "~/lib/runtime-state/state"
import { closeUsageStore } from "~/lib/token-usage"
import { messageRoutes } from "~/routes/messages/route"

// An Anthropic image block's `url` and `file` sources through the real
// `/v1/messages` route and translators, with `fetch` stubbed as the only
// upstream: a `url` source reaches a translated upstream as that URL, a `file`
// source is refused with a plain 400 that sends nothing and takes no budget
// hold, and native Messages forwards the block untouched.

const DB_PATH_ENV = "MAXIMAL_TEST_USAGE_DB_PATH"
const SHOT_URL = "https://example.com/shot.png"
const FILE = { type: "file", file_id: "file_abc" }
const URL_SOURCE = { type: "url", url: SHOT_URL }

const limits = {
  max_prompt_tokens: 128_000,
  max_context_window_tokens: 400_000,
}
const createModels = () =>
  ({
    object: "list",
    data: [
      {
        capabilities: { family: "gpt", limits, supports: {}, type: "chat" },
        id: "responses-model",
        vendor: "OpenAI",
        model_picker_enabled: true,
        supported_endpoints: ["/responses"],
        // Priced, so a request that is let through reserves a budget hold.
        billing: { token_prices: { output_price: 10 } },
      },
      {
        capabilities: { family: "gpt", limits, supports: {}, type: "chat" },
        id: "chat-model",
        vendor: "OpenAI",
        model_picker_enabled: true,
        supported_endpoints: ["/chat/completions"],
      },
      {
        capabilities: { family: "claude", limits, supports: {}, type: "chat" },
        id: "claude-model",
        vendor: "Anthropic",
        model_picker_enabled: true,
        supported_endpoints: ["/v1/messages"],
      },
    ],
  }) as unknown as typeof state.models

const claudeResult = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text: "ok" }],
  model: "claude-model",
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
}
const responsesResult = {
  id: "resp_1",
  object: "response",
  model: "responses-model",
  output: [],
  status: "completed",
  usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
}
const chatResult = {
  id: "chatcmpl-1",
  object: "chat.completion",
  created: 0,
  model: "chat-model",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content: "ok" },
      finish_reason: "stop",
    },
  ],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
}

const app = new Hono()
app.route("/v1/messages", messageRoutes)

const sentBodies: Array<string> = []
const originalFetch = globalThis.fetch
const originalConfig = getConfig()
const originalState = { ...state }

const upstreamReply = (pathname: string): unknown => {
  if (pathname.endsWith("/responses")) return responsesResult
  if (pathname.endsWith("/chat/completions")) return chatResult
  return claudeResult
}

beforeEach(async () => {
  consola.level = 0
  process.env[DB_PATH_ENV] = ":memory:"
  writeConfig({ modelMappings: [] })
  await closeUsageStore()
  __resetBudgetServiceForTests()
  sentBodies.length = 0
  state.accountType = "individual"
  state.copilotToken = "test-token"
  state.githubToken = "test-github-token"
  state.manualApprove = false
  state.verbose = false
  state.vsCodeVersion = "1.0.0"
  state.rateLimitSeconds = undefined
  state.rateLimitWait = false
  state.lastRequestTimestamp = undefined
  state.models = createModels()
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    sentBodies.push(typeof init?.body === "string" ? init.body : "")
    return Promise.resolve(Response.json(upstreamReply(url.pathname)))
  }) as unknown as typeof fetch
})

afterEach(async () => {
  consola.level = 3
  __resetBudgetServiceForTests()
  await closeUsageStore()
  Reflect.deleteProperty(process.env, DB_PATH_ENV)
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
  Object.assign(state, originalState)
  writeConfig(originalConfig)
})

const post = (model: string, source: unknown) =>
  app.request("/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: 16,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "what is this?" },
            { type: "image", source },
          ],
        },
      ],
    }),
  })

describe("Anthropic image sources on /v1/messages", () => {
  for (const model of ["responses-model", "chat-model"]) {
    test(`${model}: a url source reaches upstream as the URL`, async () => {
      const response = await post(model, URL_SOURCE)
      expect(response.status).toBe(200)
      expect(sentBodies).toHaveLength(1)
      expect(sentBodies[0]).toContain(SHOT_URL)
      expect(sentBodies[0]).not.toContain("undefined")
    })

    test(`${model}: a file source is a 400 that sends nothing`, async () => {
      const response = await post(model, FILE)
      expect(response.status).toBe(400)
      const body = (await response.json()) as {
        type: string
        error: { type: string; message: string }
      }
      expect(body.type).toBe("error")
      expect(body.error.type).toBe("invalid_request_error")
      expect(body.error.message).toContain("file_abc")
      expect(sentBodies).toEqual([])
    })
  }

  test("a refused file source takes no budget hold", async () => {
    writeConfig({
      ...getConfig(),
      budget: {
        limits: [
          {
            id: "all",
            label: "All",
            scope: { kind: "global" },
            limit: 1_000_000_000_000,
            limitReset: "daily",
            action: "block",
          },
        ],
      },
    })
    const response = await post("responses-model", FILE)
    expect(response.status).toBe(400)
    expect(getBudgetService().heldNanoAiu({ kind: "global" })).toBe(0)
  })

  test("native Messages forwards a file source untouched", async () => {
    const response = await post("claude-model", FILE)
    expect(response.status).toBe(200)
    expect(sentBodies).toHaveLength(1)
    expect(sentBodies[0]).toContain("file_abc")
  })
})
