import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import { requestContext } from "~/lib/http/request-context"
import { state } from "~/lib/runtime-state/state"
import { createMessages } from "~/services/copilot/create-messages"

// Which of the client's `anthropic-beta` values reach Copilot's /v1/messages.

const originalFetch = globalThis.fetch
const originalState = {
  accountType: state.accountType,
  copilotApiUrl: state.copilotApiUrl,
  copilotToken: state.copilotToken,
  vsCodeVersion: state.vsCodeVersion,
}

const okBody = {
  id: "msg_test",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text: "ok" }],
  model: "claude-beta-test",
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
}

let sentBeta: Array<string | null> = []
let sentVersion: Array<string | null> = []

beforeEach(() => {
  state.accountType = "individual"
  state.copilotApiUrl = undefined
  state.copilotToken = "copilot_test"
  state.vsCodeVersion = "1.0.0"
  sentBeta = []
  sentVersion = []
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    _url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const headers = new Headers(init?.headers)
    sentBeta.push(headers.get("anthropic-beta"))
    sentVersion.push(headers.get("anthropic-version"))
    return Promise.resolve(
      new Response(JSON.stringify(okBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    )
  }) as unknown as typeof fetch
})

afterEach(() => {
  state.accountType = originalState.accountType
  state.copilotApiUrl = originalState.copilotApiUrl
  state.copilotToken = originalState.copilotToken
  state.vsCodeVersion = originalState.vsCodeVersion
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
})

async function forwarded(header: string): Promise<string | null> {
  await createMessages(
    {
      model: "claude-beta-test",
      max_tokens: 16,
      messages: [{ role: "user", content: "hi" }],
    },
    header,
    { requestId: "rid-beta" },
  )
  expect(sentBeta).toHaveLength(1)
  return sentBeta[0]
}

describe("anthropic-beta forwarding to Copilot", () => {
  test("keeps the betas Copilot honors and drops the rest", async () => {
    // Claude Code 2.1.354's list.
    const claudeCode = [
      "claude-code-20250219",
      "interleaved-thinking-2025-05-14",
      "context-management-2025-06-27",
      "per-turn-control-2026-07-01",
      "mid-conversation-tool-changes-2026-07-01",
      "inline-tools-2026-09-15",
      "advisor-tool-2026-03-01",
      "thinking-token-count-2026-05-13",
      "advanced-tool-use-2025-11-20",
      "effort-2025-11-24",
      "fallback-credit-2026-06-01",
      "dangerous-tool-use-2026-09-03",
      "thinking-display-updates-2026-08-18",
      "afk-mode-2026-01-31",
    ].join(",")

    expect(await forwarded(claudeCode)).toBe(
      [
        "interleaved-thinking-2025-05-14",
        "context-management-2025-06-27",
        "per-turn-control-2026-07-01",
        "advanced-tool-use-2025-11-20",
        "thinking-display-updates-2026-08-18",
      ].join(","),
    )
  })

  test("adds no beta the client didn't send", async () => {
    expect(await forwarded("claude-code-20250219,effort-2025-11-24")).toBeNull()
  })

  test("matches an honored family with any date suffix", async () => {
    expect(
      await forwarded(
        "per-turn-control-2027-03-01,per-turn-control,context-management-x",
      ),
    ).toBe("per-turn-control-2027-03-01")
  })

  test("sends 2023-06-01 when the client sent no anthropic-version", async () => {
    await forwarded("interleaved-thinking-2025-05-14")
    expect(sentVersion).toEqual(["2023-06-01"])
  })

  test("forwards the client's anthropic-version", async () => {
    await requestContext.run(
      {
        traceId: "t",
        startTime: 0,
        clientHeaders: new Headers({ "anthropic-version": "2099-01-01" }),
        userAgent: "",
        sessionAffinity: undefined,
        parentSessionId: undefined,
        usage: {},
      },
      () => forwarded("interleaved-thinking-2025-05-14"),
    )
    expect(sentVersion).toEqual(["2099-01-01"])
  })
})
