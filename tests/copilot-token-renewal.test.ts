/**
 * A Copilot 401 asks about the Copilot token, not the sign-in (#759): the
 * completion path mints a new Copilot token with the saved GitHub token and
 * resends once. Only a mint GitHub refuses signs the account out; a resend
 * Copilot refuses too is a refusal that keeps the sign-in, and a mint that
 * can't reach GitHub is an outage.
 */

import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test"

import type { ChatCompletionsPayload } from "~/services/copilot/create-chat-completions"

import {
  __resetCopilotReachabilityForTests,
  isCopilotUnreachable,
} from "~/lib/auth/copilot-reachability"
import {
  __resetTokenDepsForTests,
  __setTokenDepsForTests,
  renewCopilotToken,
  stopCopilotRefreshLoop,
} from "~/lib/auth/token"
import { copilotBaseUrl } from "~/lib/config/api-config"
import {
  CopilotAuthFatalError,
  CopilotRefusedError,
  CopilotUnreachableError,
} from "~/lib/errors/http-errors"
import { state } from "~/lib/runtime-state/state"
import { createChatCompletions } from "~/services/copilot/create-chat-completions"

const originalFetch = globalThis.fetch

const harness = {
  mints: 0,
  mint: (): Promise<{
    token: string
    refresh_in: number
    expires_at: number
    endpoints?: { api: string }
  }> =>
    Promise.resolve({ token: "copilot_new", refresh_in: 1800, expires_at: 0 }),
  degraded: [] as Array<CopilotAuthFatalError>,
  /** Bearers Copilot accepts. */
  accepted: new Set(["copilot_new"]),
  /** Authorization of every completion call, in order. */
  sent: [] as Array<string | null>,
  /** URL of every completion call, in order. */
  urls: [] as Array<string>,
}

const payload: ChatCompletionsPayload = {
  model: "gpt-test",
  messages: [{ role: "user", content: "hi" }],
}

beforeEach(() => {
  // A short hold, so a mint that can't reach GitHub gives up quickly.
  __resetCopilotReachabilityForTests({ holdMs: 30 })
  __resetTokenDepsForTests()
  harness.mints = 0
  harness.mint = () =>
    Promise.resolve({ token: "copilot_new", refresh_in: 1800, expires_at: 0 })
  harness.degraded = []
  harness.accepted = new Set(["copilot_new"])
  harness.sent = []
  harness.urls = []
  __setTokenDepsForTests({
    getCopilotToken: () => {
      harness.mints++
      return harness.mint()
    },
    markAuthDegraded: (error) => {
      harness.degraded.push(error)
      return Promise.resolve()
    },
  })
  state.githubToken = "ghu_saved"
  state.copilotToken = "copilot_expired"
  state.vsCodeVersion = "1.0.0"
  state.accountType = "individual"
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    url: string,
    init: { headers: Headers },
  ) => {
    const auth = init.headers.get("authorization")
    harness.sent.push(auth)
    harness.urls.push(url)
    const ok =
      auth !== null && harness.accepted.has(auth.replace("Bearer ", ""))
    return Promise.resolve(
      ok ?
        Response.json({ id: "1", object: "chat.completion", choices: [] })
      : Response.json(
          { message: "IDE token expired: unauthorized: token expired" },
          { status: 401 },
        ),
    )
  }) as unknown as typeof fetch
})

afterEach(() => {
  stopCopilotRefreshLoop()
  state.copilotApiUrl = undefined
  state.githubToken = undefined
  state.copilotToken = undefined
  state.lastUpstreamRejection = undefined
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
})

afterAll(() => {
  __resetTokenDepsForTests()
})

describe("a Copilot 401", () => {
  test("mints a new Copilot token and resends once, keeping the sign-in", async () => {
    const reply = await createChatCompletions(payload, { requestId: "r" })

    expect(reply).toMatchObject({ id: "1" })
    expect(harness.mints).toBe(1)
    expect(harness.sent).toEqual([
      "Bearer copilot_expired",
      "Bearer copilot_new",
    ])
    expect(state.copilotToken).toBe("copilot_new")
    expect(state.githubToken).toBe("ghu_saved")
    expect(harness.degraded).toEqual([])
  })

  test("a burst of 401s shares one mint", async () => {
    const replies = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        createChatCompletions(payload, { requestId: `r${i}` }),
      ),
    )

    expect(replies).toHaveLength(5)
    expect(harness.mints).toBe(1)
    expect(harness.degraded).toEqual([])
  })

  test("a 401 for a token already replaced resends without minting", async () => {
    await createChatCompletions(payload, { requestId: "first" })
    // A request that was in flight with the old token answers late.
    await renewCopilotToken("copilot_expired")

    expect(harness.mints).toBe(1)
  })

  test("a mint GitHub refuses degrades the account with the mint's reason", async () => {
    const refused = new CopilotAuthFatalError("GitHub rejected it", 401, null)
    harness.mint = () => Promise.reject(refused)

    const outcome = createChatCompletions(payload, { requestId: "r" })

    expect(outcome).rejects.toBe(refused)
    await outcome.catch(() => {})
    expect(harness.degraded).toEqual([refused])
  })

  test("a mint that can't reach GitHub is an outage, not a rejection", async () => {
    harness.mint = () =>
      Promise.reject(new Error("ECONNREFUSED: Unable to connect."))

    const outcome = createChatCompletions(payload, { requestId: "r" })

    expect(outcome).rejects.toBeInstanceOf(CopilotUnreachableError)
    await outcome.catch(() => {})
    expect(harness.degraded).toEqual([])
    expect(isCopilotUnreachable()).toBe(true)
    expect(state.githubToken).toBe("ghu_saved")
  })

  test("a failed mint answers the next 401s for a few seconds", async () => {
    harness.mint = () =>
      Promise.reject(new Error("ECONNREFUSED: Unable to connect."))

    for (const id of ["a", "b"]) {
      const outcome = createChatCompletions(payload, { requestId: id })
      expect(outcome).rejects.toBeInstanceOf(CopilotUnreachableError)
      await outcome.catch(() => {})
    }

    expect(harness.mints).toBe(1)
  })

  test("a resend Copilot refuses too keeps the sign-in", async () => {
    harness.accepted = new Set()

    const outcome = createChatCompletions(payload, { requestId: "r" })

    expect(outcome).rejects.toBeInstanceOf(CopilotRefusedError)
    await outcome.catch(() => {})
    expect(harness.mints).toBe(1)
    expect(harness.sent).toHaveLength(2)
    expect(harness.degraded).toEqual([])
    expect(state.githubToken).toBe("ghu_saved")
  })

  test("without a saved GitHub token there is nothing to mint with", async () => {
    state.githubToken = undefined

    const outcome = createChatCompletions(payload, { requestId: "r" })

    expect(outcome).rejects.toBeInstanceOf(CopilotRefusedError)
    await outcome.catch(() => {})
    expect(harness.mints).toBe(0)
  })

  test("resends to the host the mint names when the account moved", async () => {
    harness.mint = () =>
      Promise.resolve({
        token: "copilot_new",
        refresh_in: 1800,
        expires_at: 0,
        endpoints: { api: "https://api.enterprise.githubcopilot.com" },
      })
    const originalHost = new URL(copilotBaseUrl(state)).host

    const reply = await createChatCompletions(payload, { requestId: "r" })

    expect(reply).toMatchObject({ id: "1" })
    expect(harness.urls.map((u) => new URL(u).host)).toEqual([
      originalHost,
      "api.enterprise.githubcopilot.com",
    ])
    expect(harness.sent).toEqual([
      "Bearer copilot_expired",
      "Bearer copilot_new",
    ])
  })

  test("drops a new token when the sign-in ended during the mint", async () => {
    harness.mint = () => {
      // Signed out while GitHub was answering.
      state.githubToken = undefined
      state.copilotToken = undefined
      return Promise.resolve({
        token: "copilot_late",
        refresh_in: 1800,
        expires_at: 0,
      })
    }

    await renewCopilotToken("copilot_expired").catch(() => {})

    expect(state.githubToken).toBeUndefined()
    expect(state.copilotToken).toBeUndefined()
  })
})
