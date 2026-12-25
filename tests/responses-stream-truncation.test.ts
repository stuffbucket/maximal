import { afterEach, beforeEach, expect, test } from "bun:test"
import { createConsola } from "consola"
import { Hono } from "hono"

import type { AnthropicMessagesPayload } from "~/lib/models/anthropic-types"

import { COMPACT_REQUEST } from "~/lib/models/compact"
import { state } from "~/lib/runtime-state/state"
import { handleWithResponsesApi } from "~/routes/messages/api-flows"

import { noopBudgetHold } from "./helpers/budget-hold"

// A Responses stream that closes before `response.completed` is an upstream
// drop: the terminal event is a typed `api_error`, never `overloaded_error`
// (which Claude Code reads as Anthropic at capacity). Uses a locally-swapped global
// fetch (restored in afterEach) rather than mocking a shared module.

// A real consola instance whose reporter records each debug call's arguments.
const capturingLogger = (logs: Array<Array<unknown>>) =>
  createConsola({
    level: 4,
    reporters: [{ log: (entry) => void logs.push(entry.args) }],
  })

const originalFetch = globalThis.fetch
const originalState = {
  copilotToken: state.copilotToken,
  vsCodeVersion: state.vsCodeVersion,
  accountType: state.accountType,
  models: state.models,
  manualApprove: state.manualApprove,
}

beforeEach(() => {
  state.copilotToken = "test-token"
  state.vsCodeVersion = "1.0.0"
  state.accountType = "individual"
  state.manualApprove = false
  state.models = {
    object: "list",
    data: [
      {
        capabilities: { limits: { max_prompt_tokens: 128000 }, supports: {} },
        id: "gpt-test",
        supported_endpoints: ["/responses"],
      },
    ],
  } as typeof state.models
})

afterEach(() => {
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
  Object.assign(state, originalState)
})

function truncatedStream(): Response {
  const created = {
    type: "response.created",
    sequence_number: 0,
    response: {
      id: "resp_1",
      model: "gpt-test",
      object: "response",
      status: "in_progress",
      output: [],
    },
  }
  return new Response(
    `event: response.created\ndata: ${JSON.stringify(created)}\n\n`,
    {
      headers: { "content-type": "text/event-stream" },
    },
  )
}

test("a Responses stream that ends early emits an api_error, never overloaded_error", async () => {
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = (() =>
    Promise.resolve(truncatedStream())) as unknown as typeof fetch

  const payload: AnthropicMessagesPayload = {
    model: "gpt-test",
    max_tokens: 1024,
    stream: true,
    messages: [{ role: "user", content: "hello" }],
  }
  const app = new Hono()
  app.post("/", (c) =>
    handleWithResponsesApi(c, payload, {
      hold: noopBudgetHold(),
      logger: capturingLogger([]),
      requestId: "req-1",
      sessionId: "sess-1",
      selectedModel: state.models?.data[0],
    }),
  )

  const text = await (await app.request("/", { method: "POST" })).text()
  const errorData = text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map(
      (line) =>
        JSON.parse(line.slice(6)) as { type: string; error?: { type: string } },
    )
    .find((event) => event.type === "error")

  expect(errorData?.error?.type).toBe("api_error")
})

const item = {
  type: "reasoning",
  id: "private-id",
  encrypted_content: "private-🔑",
  summary: [{ type: "summary_text", text: "private-é" }],
}
const result = {
  id: "private-result",
  model: "gpt-test",
  status: "incomplete",
  incomplete_details: { reason: "max_output_tokens" },
  output: [item],
}

function sse(frames: Array<unknown>) {
  return new Response(
    frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""),
    {
      headers: { "content-type": "text/event-stream" },
    },
  )
}

async function observe(response: Response, stream = true) {
  let requestBytes = 0
  const logs: Array<Array<unknown>> = []
  const fake = (_url: unknown, init?: RequestInit) => {
    requestBytes =
      typeof init?.body === "string" ? Buffer.byteLength(init.body) : 0
    return Promise.resolve(response)
  }
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch =
    fake as unknown as typeof fetch
  const app = new Hono()
  app.post("/", (c) =>
    handleWithResponsesApi(
      c,
      {
        model: "gpt-test",
        max_tokens: 1024,
        stream,
        messages: [
          { role: "user", content: "private-prompt 🌱" },
          {
            role: "assistant",
            content: [
              {
                type: "thinking",
                thinking: "private-thought",
                signature: "private-replay@rs_private",
              },
            ],
          },
          { role: "user", content: "continue" },
        ],
      },
      {
        hold: noopBudgetHold(),
        requestId: "private-request",
        compactType: COMPACT_REQUEST,
        logger: capturingLogger(logs),
      },
    ),
  )
  const reply = await app.request("/", { method: "POST" })
  return { reply, logs, requestBytes }
}

for (const stream of [true, false]) {
  test(`Responses diagnostics count UTF-8 bytes once without content (stream=${stream})`, async () => {
    const response =
      stream ?
        sse([
          { type: "response.output_item.added", output_index: 0, item },
          { type: "response.output_item.done", output_index: 0, item },
          {
            type: "response.output_text.delta",
            output_index: 1,
            delta: "private-answer",
          },
          { type: "response.incomplete", response: result },
        ])
      : Response.json(result)
    const { reply, logs, requestBytes } = await observe(response, stream)
    expect(await reply.text()).toContain("private-🔑@private-id")
    expect(JSON.stringify(logs)).not.toContain("private")
    const summaries = logs.filter(
      ([label]) => label === "Responses diagnostics",
    )
    expect(summaries).toHaveLength(1)
    const time: unknown = stream ? expect.any(Number) : null
    expect(requestBytes).toBeGreaterThan(0)
    expect(summaries[0][1]).toMatchObject({
      transport: stream ? "sse" : "json",
      compact: true,
      requestBytes,
      replayBytes: 14,
      termination: "incomplete",
      incompleteReason: "max_output_tokens",
      reasoningItems: 1,
      encryptedBytes: 12,
      summaryBytes: 10,
      signatures: 1,
      signatureBytes: 23,
      firstReasoningMs: time,
      firstTextMs: time,
    })
  })
}

test("complete empty output is measured; truncation is not", async () => {
  for (const complete of [true, false]) {
    const { reply, logs } = await observe(
      complete ?
        sse([
          {
            type: "response.completed",
            response: {
              ...result,
              status: "completed",
              output: [],
              incomplete_details: null,
            },
          },
        ])
      : truncatedStream(),
    )
    await reply.text()
    expect(
      logs.find(([label]) => label === "Responses diagnostics")?.[1],
    ).toMatchObject({
      termination: complete ? "completed" : "truncated",
      reasoningItems: complete ? 0 : null,
      signatureBytes: complete ? 0 : null,
      firstReasoningMs: null,
      firstTextMs: null,
    })
  }
})

test("cancelling the downstream reader emits one summary with unknown totals", async () => {
  const { reply, logs } = await observe(
    sse([{ type: "response.output_item.done", output_index: 0, item }]),
  )
  await reply.body?.cancel()
  await Bun.sleep(0)
  const summaries = logs.filter(([label]) => label === "Responses diagnostics")
  expect(summaries).toHaveLength(1)
  expect(summaries[0][1]).toMatchObject({
    termination: "cancelled",
    signatureBytes: null,
    reasoningItems: null,
  })
})
