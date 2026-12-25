/**
 * forwardError's replies about Copilot's credential: 503, never 401/403, and
 * no side effects (only a mint GitHub refused degrades the account, where the
 * mint failed). The degrade itself is NON-DESTRUCTIVE: it drops the live
 * in-memory token and flags the active account needs-reauth but RETAINS the
 * on-disk credential (it does NOT unlink the token file or remove the
 * account). The old behaviour ran signOut()+unlink; these tests guard that a
 * rejection can never delete the saved credential.
 *
 * Registry/token paths are isolated to a temp MAXIMAL_CONFIG_DIR by the global
 * test preload (tests/test-setup.ts), so the real registry is never touched. We
 * still stub fs.unlink so an assertion can prove it is never called on the
 * token path.
 */

import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test"

// Capture the real module BEFORE mocking so afterAll can restore it
// (mock.module is process-wide; without the restore, a later test
// file in the same `bun test` process gets our stub).
const realFsPromisesModule = { ...(await import("node:fs/promises")) }
const unlinkCalls: Array<string> = []
await mock.module("node:fs/promises", () => ({
  ...realFsPromisesModule,
  default: {
    ...(realFsPromisesModule as { default: object }).default,
    unlink: (p: string) => {
      unlinkCalls.push(p)
      return Promise.resolve()
    },
  },
  unlink: (p: string) => {
    unlinkCalls.push(p)
    return Promise.resolve()
  },
}))
afterAll(async () => {
  await mock.module("node:fs/promises", () => realFsPromisesModule)
})

const errorMod = await import("~/lib/errors/error")
const { CopilotAuthFatalError, forwardError, HTTPError } = errorMod
const { CopilotRefusedError } = await import("~/lib/errors/http-errors")
const stateMod = await import("~/lib/runtime-state/state")
const { state } = stateMod
const { PATHS } = await import("~/lib/platform/paths")
const {
  accountKey,
  addAccountToDefaultRegistry,
  emptyRegistry,
  makeAccountRecord,
  readDefaultRegistry,
  writeDefaultRegistry,
} = await import("~/lib/auth/github-token-store")
const { __resetAuthControllerForTests, getAuthStatus, markAuthDegraded } =
  await import("~/lib/auth/auth-controller")
const { __resetCopilotReachabilityForTests } =
  await import("~/lib/auth/copilot-reachability")

beforeEach(async () => {
  // Reset the auth state machine (so markAuthDegraded's idempotency guard
  // doesn't dedupe across cases) and the temp registry between tests.
  __resetAuthControllerForTests()
  __resetCopilotReachabilityForTests()
  await writeDefaultRegistry(emptyRegistry())
  unlinkCalls.length = 0
  state.githubToken = undefined
})

interface CapturedResponse {
  body: unknown
  status: number
  headers: Record<string, string>
}

function makeContextStub(): {
  ctx: {
    json: (body: unknown, status?: number) => Response
    header: (name: string, value: string) => void
  }
  captured: CapturedResponse
} {
  const captured: CapturedResponse = {
    body: undefined,
    status: 0,
    headers: {},
  }
  const ctx = {
    json(body: unknown, status?: number): Response {
      captured.body = body
      captured.status = status ?? 200
      return new Response(JSON.stringify(body), {
        status: status ?? 200,
        headers: { "content-type": "application/json" },
      })
    },
    header(name: string, value: string): void {
      captured.headers[name] = value
    },
  }
  return { ctx, captured }
}

describe("forwardError", () => {
  test("CopilotAuthFatalError: 503 auth_fatal, never 401/403, not retried", async () => {
    state.githubToken = "gho_pretend_real"
    const { ctx, captured } = makeContextStub()
    const error = new CopilotAuthFatalError(
      "tos",
      403,
      "https://github.com/site/terms",
    )

    const response = await forwardError(
      ctx as unknown as Parameters<typeof forwardError>[0],
      error,
    )

    expect(captured.status).toBe(503)
    expect(response.status).toBe(503)
    expect(captured.headers["x-should-retry"]).toBe("false")
    expect(captured.body).toEqual({
      error: {
        message: "tos",
        type: "auth_fatal",
        remediation_url: "https://github.com/site/terms",
      },
    })
  })

  test("CopilotAuthFatalError without remediation URL: omits remediation_url field", async () => {
    const { ctx, captured } = makeContextStub()
    const error = new CopilotAuthFatalError("subscription_lapsed", 401, null)

    await forwardError(
      ctx as unknown as Parameters<typeof forwardError>[0],
      error,
    )

    expect(captured.status).toBe(503)
    expect(captured.body).toEqual({
      error: {
        message: "subscription_lapsed",
        type: "auth_fatal",
      },
    })
  })

  test("a degraded account is RETAINED — flagged needs-reauth, never unlinked or removed", async () => {
    // Seed an active account in the (temp-isolated) registry.
    await addAccountToDefaultRegistry(
      makeAccountRecord({
        login: "alice",
        host: "github.com",
        token: "ghu_seed_credential",
        addedVia: "device-code",
      }),
    )
    state.githubToken = "ghu_seed_credential"

    // What a mint GitHub refused does (setupCopilotToken).
    await markAuthDegraded(new CopilotAuthFatalError("revoked", 401, null))

    const reg = await readDefaultRegistry()
    const key = accountKey("alice", "github.com")
    // The credential is RETAINED — the bug was deleting it here.
    expect(key in reg.accounts).toBe(true)
    expect(reg.accounts[key].token).toBe("ghu_seed_credential")
    expect(reg.accounts[key].needsReauth).toBe(true)
    expect(reg.accounts[key].lastError?.status).toBe(401)
    // The token file is never unlinked on an upstream rejection.
    expect(unlinkCalls).not.toContain(PATHS.GITHUB_TOKEN_PATH)
    // Live in-memory token is still dropped (fail fast).
    expect(state.githubToken).toBeUndefined()
  })

  test("a reply about Copilot's credential never degrades the account", async () => {
    // Only the token endpoint can reject the sign-in; a completion's refusal
    // (even with a fresh token) or a sign-in reply leaves the account alone.
    await addAccountToDefaultRegistry(
      makeAccountRecord({
        login: "alice",
        host: "github.com",
        token: "ghu_seed_credential",
        addedVia: "device-code",
      }),
    )
    state.githubToken = "ghu_seed_credential"

    for (const error of [
      new CopilotRefusedError("expired", 401, null),
      new CopilotAuthFatalError("expired", 401, null),
    ]) {
      const { ctx, captured } = makeContextStub()
      await forwardError(
        ctx as unknown as Parameters<typeof forwardError>[0],
        error,
      )
      expect(captured.status).toBe(503)
    }

    const reg = await readDefaultRegistry()
    const key = accountKey("alice", "github.com")
    expect(reg.accounts[key].needsReauth ?? false).toBe(false)
    expect(state.githubToken).toBe("ghu_seed_credential")
    expect(getAuthStatus().state).not.toBe("error")
  })

  test("HTTPError: leaves githubToken untouched and forwards upstream status", async () => {
    state.githubToken = "gho_pretend_real"
    const { ctx, captured } = makeContextStub()
    const upstream = new Response("nope", { status: 429 })
    const error = new HTTPError("nope", upstream)

    const response = await forwardError(
      ctx as unknown as Parameters<typeof forwardError>[0],
      error,
    )

    expect(state.githubToken).toBe("gho_pretend_real")
    expect(captured.status).toBe(429)
    expect(response.status).toBe(429)
    expect((captured.body as { error: { type: string } }).error.type).toBe(
      "error",
    )
  })
})
