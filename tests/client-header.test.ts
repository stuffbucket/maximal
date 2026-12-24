import { afterEach, expect, test } from "bun:test"
import { Hono } from "hono"

import { copilotHeaders } from "~/lib/config/api-config"
import { clientHeader, requestContext } from "~/lib/http/request-context"
import { traceIdMiddleware } from "~/lib/http/trace"
import { state } from "~/lib/runtime-state/state"
import { createMessages } from "~/services/copilot/create-messages"

// Client headers reach upstream builders through the request context, by name.

const originalOauthApp = process.env.MAXIMAL_GITHUB_OAUTH_APP
const originalFetch = globalThis.fetch
const originalCopilotToken = state.copilotToken

afterEach(() => {
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
  state.copilotToken = originalCopilotToken
  if (originalOauthApp === undefined) {
    delete process.env.MAXIMAL_GITHUB_OAUTH_APP
  } else {
    process.env.MAXIMAL_GITHUB_OAUTH_APP = originalOauthApp
  }
})

test("the trace middleware exposes the client's headers by name", async () => {
  const app = new Hono()
  app.use(traceIdMiddleware)
  app.get("/", (c) =>
    c.json({
      version: clientHeader("anthropic-version") ?? null,
      blank: clientHeader("x-blank") ?? null,
      absent: clientHeader("x-absent") ?? null,
    }),
  )

  const response = await app.request("/", {
    headers: { "anthropic-version": " 2023-06-01 ", "x-blank": "  " },
  })

  expect(await response.json()).toEqual({
    version: "2023-06-01",
    blank: null,
    absent: null,
  })
})

test("clientHeader is undefined outside a request", () => {
  expect(clientHeader("anthropic-version")).toBeUndefined()
})

test("opencode forwards the client's UA and session headers, not its key", () => {
  process.env.MAXIMAL_GITHUB_OAUTH_APP = "opencode"

  const headers = requestContext.run(
    {
      traceId: "t",
      startTime: 0,
      clientHeaders: new Headers({
        "user-agent": "opencode/1.2.3 ai-sdk/x",
        "x-session-affinity": "affinity-1",
        "x-parent-session-id": "parent-1",
        "x-api-key": "client-secret",
      }),
      userAgent: "",
      sessionAffinity: undefined,
      parentSessionId: undefined,
      usage: {},
    },
    () => copilotHeaders(state),
  )

  expect(headers["User-Agent"]).toStartWith("opencode/1.2.3")
  expect(headers["x-session-affinity"]).toBe("affinity-1")
  expect(headers["x-parent-session-id"]).toBe("parent-1")
  expect(Object.values(headers)).not.toContain("client-secret")
})

test("a client's anthropic-version reaches Copilot through the middleware", async () => {
  state.copilotToken = "copilot_test"
  const sent: Array<string | null> = []
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    sent.push(new Headers(init?.headers).get("anthropic-version"))
    return Promise.resolve(
      Response.json({
        id: "msg_test",
        type: "message",
        role: "assistant",
        content: [{ type: "text", text: "ok" }],
        model: "claude-test",
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    )
  }) as unknown as typeof fetch

  const app = new Hono()
  app.use(traceIdMiddleware)
  app.post("/v1/messages", async (c) => {
    await createMessages(
      {
        model: "claude-test",
        max_tokens: 16,
        messages: [{ role: "user", content: "hi" }],
      },
      undefined,
      { requestId: "rid" },
    )
    return c.body(null, 204)
  })

  await app.request("/v1/messages", {
    method: "POST",
    headers: { "anthropic-version": "2099-01-01" },
  })

  expect(sent).toEqual(["2099-01-01"])
})
