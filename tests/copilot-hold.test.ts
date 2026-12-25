/**
 * While Maximal can't reach Copilot, it does the retrying (#757): a request
 * waits before any byte is sent, goes ahead when a background mint or
 * refresh gets through, and after the window gets a retryable 503 that
 * doesn't ask anyone to sign in. Once one request has waited the whole
 * window, later ones are answered at once until Copilot is back.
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

import type { ChatCompletionsPayload } from "~/services/copilot/create-chat-completions"

import {
  __resetAuthControllerForTests,
  markCopilotUnreachable,
  markSignedIn,
} from "~/lib/auth/auth-controller"
import {
  __resetCopilotReachabilityForTests,
  noteCopilotReachable,
} from "~/lib/auth/copilot-reachability"
import { awaitCopilotAccess, requireGithubAuth } from "~/lib/auth/request-auth"
import {
  __resetTokenDepsForTests,
  __setTokenDepsForTests,
  setupCopilotToken,
  stopCopilotRefreshLoop,
} from "~/lib/auth/token"
import {
  COPILOT_UNREACHABLE_REPLY,
  CopilotConnectionLostError,
  CopilotUnreachableError,
} from "~/lib/errors/http-errors"
import { proxyErrorHandler } from "~/lib/errors/proxy-errors"
import { requestContext } from "~/lib/http/request-context"
import { state } from "~/lib/runtime-state/state"
import { createChatCompletions } from "~/services/copilot/create-chat-completions"

const HOLD_MS = 300
const originalFetch = globalThis.fetch

type Outcome = "ok" | "refused" | "connect" | "reset" | "expired"
const harness = {
  /** What the next completion calls meet, in order; then `rest`. */
  queue: [] as Array<Outcome>,
  rest: "ok" as Outcome,
  calls: 0,
  mints: 0,
  mintOk: true,
}

const payload: ChatCompletionsPayload = {
  model: "gpt-test",
  messages: [{ role: "user", content: "hi" }],
}

function transportError(code: string): Error {
  return Object.assign(new TypeError(`${code}: failed`), { code })
}

beforeEach(() => {
  __resetCopilotReachabilityForTests({ holdMs: HOLD_MS })
  __resetAuthControllerForTests()
  __resetTokenDepsForTests()
  harness.queue = []
  harness.rest = "ok"
  harness.calls = 0
  harness.mints = 0
  harness.mintOk = true
  __setTokenDepsForTests({
    getCopilotToken: () => {
      harness.mints++
      return harness.mintOk ?
          Promise.resolve({
            token: `copilot_${harness.mints}`,
            refresh_in: 1800,
            expires_at: 0,
          })
        : Promise.reject(transportError("ECONNREFUSED"))
    },
    markAuthDegraded: () => Promise.resolve(),
  })
  state.githubToken = "ghu_saved"
  state.copilotToken = "copilot_0"
  state.vsCodeVersion = "1.0.0"
  state.accountType = "individual"
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = ((
    _url: string,
    init: { headers: Headers },
  ) => {
    harness.calls++
    const outcome = harness.queue.shift() ?? harness.rest
    if (outcome === "connect") {
      return Promise.reject(transportError("ECONNREFUSED"))
    }
    if (outcome === "reset") return Promise.reject(transportError("ECONNRESET"))
    const bearer = init.headers.get("authorization")
    if (outcome === "expired" && bearer === "Bearer copilot_0") {
      return Promise.resolve(
        Response.json({ message: "token expired" }, { status: 401 }),
      )
    }
    return Promise.resolve(
      Response.json({ id: bearer, object: "chat.completion", choices: [] }),
    )
  }) as unknown as typeof fetch
})

afterEach(() => {
  stopCopilotRefreshLoop()
  state.githubToken = undefined
  state.copilotToken = undefined
  state.lastUpstreamRejection = undefined
  ;(globalThis as unknown as { fetch: typeof fetch }).fetch = originalFetch
})

afterAll(() => {
  __resetTokenDepsForTests()
  __resetCopilotReachabilityForTests()
  __resetAuthControllerForTests()
})

const complete = () => createChatCompletions(payload, { requestId: "r" })

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))

describe("a request that can't connect to Copilot", () => {
  test("waits, and goes ahead when Copilot is back inside the window", async () => {
    harness.queue = ["connect"]
    const started = Date.now()
    const reply = complete()

    await tick(50)
    noteCopilotReachable() // a background mint got through

    expect(await reply).toMatchObject({ object: "chat.completion" })
    expect(harness.calls).toBe(2)
    expect(Date.now() - started).toBeLessThan(HOLD_MS)
  })

  test("gets the retryable 503 when the window runs out, and later ones get it at once", async () => {
    harness.rest = "connect"

    const first = complete()
    expect(first).rejects.toBeInstanceOf(CopilotUnreachableError)
    await first.catch(() => {})

    const started = Date.now()
    const second = complete()
    expect(second).rejects.toBeInstanceOf(CopilotUnreachableError)
    await second.catch(() => {})
    expect(Date.now() - started).toBeLessThan(HOLD_MS / 2)

    // Copilot is back: the circuit closes and requests go through again.
    harness.rest = "ok"
    noteCopilotReachable()
    expect(await complete()).toMatchObject({ object: "chat.completion" })
  })

  test("shares the request's one window with an earlier wait at the gate", async () => {
    harness.rest = "connect"
    const started = Date.now()

    const outcome = requestContext.run(
      {
        traceId: "t",
        startTime: started,
        userAgent: "",
        sessionAffinity: undefined,
        clientHeaders: new Headers(),
        usage: {},
        // The gate already held this request for most of its window.
        copilotHoldDeadlineMs: started + 50,
      },
      complete,
    )

    expect(outcome).rejects.toBeInstanceOf(CopilotUnreachableError)
    await outcome.catch(() => {})
    expect(Date.now() - started).toBeLessThan(HOLD_MS / 2)
  })

  test("a broken connection after sending isn't resent", async () => {
    harness.queue = ["reset"]

    const outcome = complete()

    expect(outcome).rejects.toBeInstanceOf(CopilotConnectionLostError)
    await outcome.catch(() => {})
    expect(harness.calls).toBe(1)
  })
})

describe("a Copilot 401 whose mint can't reach GitHub", () => {
  test("concurrent requests share one mint and one recovery", async () => {
    harness.rest = "expired"
    harness.mintOk = false

    const replies = Promise.all(Array.from({ length: 5 }, () => complete()))
    await tick(50)
    expect(harness.mints).toBe(1)

    // The background retry mints a new token.
    harness.mintOk = true
    await setupCopilotToken()

    const done = await replies
    expect(done).toHaveLength(5)
    for (const reply of done) {
      expect(reply).toMatchObject({ id: "Bearer copilot_2" })
    }
    expect(harness.mints).toBe(2)
  })
})

/** An inference route module: the holding gate, then a handler. */
function app(): Hono {
  const routes = new Hono()
  routes.onError(proxyErrorHandler("openai"))
  routes.use(awaitCopilotAccess)
  routes.post("/", (c) => c.text("forwarded"))
  return routes
}

describe("the inference gate while a saved sign-in reconnects", () => {
  test("holds the request and lets it through once the sign-in reconnects", async () => {
    state.githubToken = undefined
    markCopilotUnreachable()

    const reply = app().request("/", { method: "POST" })
    await tick(50)
    state.githubToken = "ghu_saved"
    markSignedIn("alice")

    const res = await reply
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("forwarded")
  })

  test("a device-code sign-in whose mint couldn't reach GitHub doesn't pass the gate", async () => {
    // The GitHub token stays in memory; no Copilot token was minted.
    state.copilotToken = undefined
    markCopilotUnreachable()

    const res = await app().request("/", { method: "POST" })

    expect(res.status).toBe(503)
    expect(res.headers.get("retry-after")).toBe("15")
    expect(res.headers.get("x-should-retry")).toBeNull()
    expect(await res.json()).toEqual({
      error: {
        message: COPILOT_UNREACHABLE_REPLY,
        type: "service_unavailable",
        code: "copilot_unreachable",
      },
    })
  })

  test("a client that leaves ends its hold", async () => {
    state.githubToken = undefined
    markCopilotUnreachable()
    const controller = new AbortController()

    const reply = Promise.resolve(
      app().request("/", { method: "POST", signal: controller.signal }),
    )
    await tick(20)
    const started = Date.now()
    controller.abort()
    await reply.catch(() => {})

    expect(Date.now() - started).toBeLessThan(HOLD_MS / 2)
    // The hold ended without opening the circuit: the next one still waits.
    const next = app().request("/", { method: "POST" })
    await tick(20)
    state.githubToken = "ghu_saved"
    markSignedIn("alice")
    expect((await next).status).toBe(200)
  })
})

describe("/usage while a saved sign-in reconnects", () => {
  test("answers the typed 503 at once, without holding", async () => {
    state.githubToken = undefined
    markCopilotUnreachable()
    const routes = new Hono()
    routes.use(requireGithubAuth)
    routes.get("/usage", (c) => c.text("quota"))

    const started = Date.now()
    const res = await routes.request("/usage")

    expect(Date.now() - started).toBeLessThan(HOLD_MS / 2)
    expect(res.status).toBe(503)
    expect(res.headers.get("retry-after")).toBe("15")
    expect(await res.json()).toEqual({
      error: "copilot_unreachable",
      message: COPILOT_UNREACHABLE_REPLY,
    })
  })

  test("without any sign-in it is still 401 not_authenticated", async () => {
    state.githubToken = undefined
    const routes = new Hono()
    routes.use(requireGithubAuth)
    routes.get("/usage", (c) => c.text("quota"))

    const res = await routes.request("/usage")

    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ error: "not_authenticated" })
  })
})
