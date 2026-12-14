/**
 * renewCopilotTokenAfterRejection: the mint `sendRequest` runs after Copilot
 * answers 401, before retrying the request once.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import {
  __resetCopilotReachabilityForTests,
  isCopilotUnreachable,
} from "~/lib/auth/copilot-reachability"
import { CopilotAuthFatalError } from "~/lib/errors/error"
import { state } from "~/lib/runtime-state/state"

// See token-auth-fatal.test.ts: `?nomock` keeps a sibling file's
// mock.module("~/lib/auth/token") stub out of this file.
const tokenSpec = "../src/lib/auth/token.ts?nomock=token-renewal"
const tokenMod = (await import(tokenSpec)) as typeof import("~/lib/auth/token")
const {
  __resetTokenDepsForTests,
  __setTokenDepsForTests,
  renewCopilotTokenAfterRejection,
  stopCopilotRefreshLoop,
} = tokenMod

type TokenResult = { token: string; refresh_in: number; expires_at: number }

const ok = (token: string): TokenResult => ({
  token,
  refresh_in: 1800,
  expires_at: Date.now() / 1000 + 1800,
})

let mint: () => Promise<TokenResult>
let mints = 0
const originalState = {
  githubToken: state.githubToken,
  copilotToken: state.copilotToken,
  copilotApiUrl: state.copilotApiUrl,
}

beforeEach(() => {
  mints = 0
  mint = () => Promise.resolve(ok("copilot-new"))
  state.githubToken = "ghu_signed_in"
  state.copilotToken = "copilot-expired"
  __setTokenDepsForTests({
    getCopilotToken: () => {
      mints++
      return mint()
    },
  })
})

afterEach(() => {
  __resetCopilotReachabilityForTests()
  stopCopilotRefreshLoop()
  __resetTokenDepsForTests()
  Object.assign(state, originalState)
})

describe("renewCopilotTokenAfterRejection", () => {
  test("mints a new bearer once for concurrent rejections", async () => {
    const pending = Promise.withResolvers<TokenResult>()
    mint = () => pending.promise

    const first = renewCopilotTokenAfterRejection("copilot-expired")
    const second = renewCopilotTokenAfterRejection("copilot-expired")
    pending.resolve(ok("copilot-new"))

    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(mints).toBe(1)
    expect(state.copilotToken).toBe("copilot-new")
  })

  test("a bearer already replaced needs no mint", async () => {
    state.copilotToken = "copilot-newer"
    expect(await renewCopilotTokenAfterRejection("copilot-expired")).toBe(true)
    expect(mints).toBe(0)
  })

  test("a rejected mint keeps the 401 for the degrade path", async () => {
    mint = () =>
      Promise.reject(new CopilotAuthFatalError("Bad credentials", 401, null))
    expect(await renewCopilotTokenAfterRejection("copilot-expired")).toBe(false)
    expect(state.copilotToken).toBe("copilot-expired")
  })

  test("a mint that can't reach GitHub counts as an outage, not a rejection", async () => {
    mint = () => Promise.reject(new TypeError("fetch failed"))
    expect(await renewCopilotTokenAfterRejection("copilot-expired")).toBe(false)
    expect(isCopilotUnreachable()).toBe(true)
  })

  test("a rejected mint is not counted as an outage", async () => {
    mint = () =>
      Promise.reject(new CopilotAuthFatalError("Bad credentials", 401, null))
    await renewCopilotTokenAfterRejection("copilot-expired")
    expect(isCopilotUnreachable()).toBe(false)
  })

  test("a gho_ token is the bearer itself, so there is nothing to mint", async () => {
    state.githubToken = "gho_direct"
    expect(await renewCopilotTokenAfterRejection("copilot-expired")).toBe(false)
    expect(mints).toBe(0)
  })

  test("a sign-in change during the mint discards the new bearer", async () => {
    mint = () => {
      state.githubToken = undefined
      return Promise.resolve(ok("copilot-new"))
    }
    expect(await renewCopilotTokenAfterRejection("copilot-expired")).toBe(false)
    expect(state.copilotToken).toBe("copilot-expired")
  })
})
