/**
 * The notices a connector raises (`ctx.surface.notify`) as its state
 * changes: connected again, lost its sign-in, broke while working, or a
 * browser sign-in that ended without connecting. Each goes to the person as
 * an OS notification (src/lib/notify), so a normal start, the person's own
 * actions and repeats stay quiet.
 */

import { loadPlugin, waitFor } from "@stuffbucket/maximal-plugin-sdk/testing"
import { afterEach, describe, expect, test } from "bun:test"

import type { AuthStrategy } from "../src/auth/token-provider"

import { resetSealedCacheScopes } from "../src/auth/sealed-cache"
import { defineRemoteMcpConnector } from "../src/define"
import { ConnectorError } from "../src/errors"
import {
  CONNECTED_NOTICE,
  CONNECTOR_ERROR_NOTICE,
  SIGN_IN_NEEDED_NOTICE,
  TERMS_FILE,
} from "../src/state"
import { ADA, fakeAuth, FakeTokenProvider } from "../src/testing/fake-auth"
import {
  startFakeRemoteMcp,
  type FakeRemoteMcp,
} from "../src/testing/fake-server"
import { EXAMPLE_MANIFEST, TERMS_URL } from "./fixtures"

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  resetSealedCacheScopes()
})

const ACCEPTED = {
  example: {
    [TERMS_FILE]: JSON.stringify({ accepted: true, terms: TERMS_URL }),
  },
}

function fake(): FakeRemoteMcp {
  const server = startFakeRemoteMcp()
  cleanups.push(() => server.close())
  return server
}

async function load(
  server: FakeRemoteMcp,
  tokens: FakeTokenProvider | AuthStrategy,
) {
  const auth: AuthStrategy =
    tokens instanceof FakeTokenProvider ?
      { type: "fake", interactive: true, create: () => tokens }
    : tokens
  const module = defineRemoteMcpConnector(EXAMPLE_MANIFEST, {
    endpoint: server.url,
    auth,
    retryDelaysMs: [1],
    sleep: async () => {},
    signInTimeoutMs: 60_000,
  })
  const plugin = await loadPlugin(module, {}, { storage: ACCEPTED })
  cleanups.push(() => plugin.dispose())
  return plugin
}

/** The notices a loaded connector has raised, oldest first. */
function noticesOf(plugin: Awaited<ReturnType<typeof load>>) {
  return plugin.testbed.events.flatMap((event) =>
    event.notice ? [event.notice] : [],
  )
}

describe("connector notices", () => {
  test("signing in raises a 'connected' notice; a cached sign-in at start doesn't", async () => {
    const server = fake()
    const cached = await load(server, new FakeTokenProvider(ADA))
    await waitFor(() => cached.status()?.code === "ready")
    expect(noticesOf(cached)).toEqual([])

    const strategy = fakeAuth({ account: { username: "ada@contoso.com" } })
    const plugin = await load(server, strategy)
    await waitFor(() => plugin.status()?.code === "signin-needed")
    await plugin.runAction("sign-in")
    expect(plugin.status()?.code).toBe("ready")
    expect(noticesOf(plugin)).toEqual([
      {
        code: CONNECTED_NOTICE,
        message: "Example is connected as ada@contoso.com.",
        params: { connector: "Example", account: "ada@contoso.com" },
      },
    ])
  })

  test("a working connector that loses its sign-in says so once, not at start or on sign-out", async () => {
    const server = fake()
    const plugin = await load(server, new FakeTokenProvider(ADA))
    await waitFor(() => plugin.status()?.code === "ready")
    server.token = "revoked"
    await plugin.callTool("search_paths", {})
    expect(plugin.status()?.code).toBe("signin-needed")
    // Signed in again, then lost again within a few minutes: quiet.
    server.token = "token-1"
    await plugin.runAction("sign-in")
    expect(plugin.status()?.code).toBe("ready")
    server.token = "revoked"
    await plugin.callTool("search_paths", {})
    expect(plugin.status()?.code).toBe("signin-needed")
    expect(noticesOf(plugin).map((notice) => notice.code)).toEqual([
      SIGN_IN_NEEDED_NOTICE,
      CONNECTED_NOTICE,
    ])
    expect(noticesOf(plugin)[0]).toEqual({
      code: SIGN_IN_NEEDED_NOTICE,
      message:
        "Sign in to Example again: Example did not accept your sign-in (HTTP 401). Sign in again.",
      params: { connector: "Example" },
    })

    // Signing out yourself is not news; neither is an expired sign-in at start.
    server.token = "token-1"
    const quiet = await load(server, new FakeTokenProvider(ADA))
    await waitFor(() => quiet.status()?.code === "ready")
    await quiet.runAction("sign-out")
    expect(quiet.status()?.code).toBe("signin-needed")
    const expired = new FakeTokenProvider(ADA)
    expired.tokenError = new ConnectorError("signed-out", "Expired.")
    const atStart = await load(server, expired)
    await waitFor(() => atStart.status()?.code === "signin-needed")
    expect([...noticesOf(quiet), ...noticesOf(atStart)]).toEqual([])
  })

  test("a working connector that breaks says so; one that fails at start doesn't", async () => {
    const server = fake()
    const tokens = new FakeTokenProvider(ADA)
    const plugin = await load(server, tokens)
    await waitFor(() => plugin.status()?.code === "ready")
    tokens.tokenError = new ConnectorError(
      "conditional-access",
      "Your organization's sign-in policy blocked Example.",
    )
    await plugin.callTool("search_paths", {})
    expect(plugin.status()?.code).toBe("error")
    expect(noticesOf(plugin)).toEqual([
      {
        code: CONNECTOR_ERROR_NOTICE,
        message:
          "Example stopped working: Your organization's sign-in policy blocked Example.",
        params: { connector: "Example" },
      },
    ])

    server.fail({ status: 403, rpc: "initialize", body: "AADSTS65001" })
    const atStart = await load(server, new FakeTokenProvider(ADA))
    await waitFor(() => atStart.status()?.state === "error")
    expect(noticesOf(atStart)).toEqual([])
  })

  test("a browser sign-in that times out or is cancelled there says so", async () => {
    const server = fake()
    const tokens = new FakeTokenProvider()
    tokens.manualSignIn = true
    const plugin = await load(server, tokens)
    await waitFor(() => plugin.status()?.code === "signin-needed")
    const signingIn = plugin.runAction("sign-in")
    await waitFor(() => tokens.signInPending)
    tokens.failSignIn(
      new ConnectorError(
        "sign-in-timeout",
        "Sign-in timed out after 1 minute(s). Try again.",
      ),
    )
    await signingIn
    expect(plugin.status()?.code).toBe("signin-needed")
    expect(noticesOf(plugin)).toEqual([
      {
        code: SIGN_IN_NEEDED_NOTICE,
        message:
          "Sign in to Example again: Sign-in timed out after 1 minute(s). Try again.",
        params: { connector: "Example" },
      },
    ])

    // Cancel in Settings is the person's own doing: no notice.
    const other = new FakeTokenProvider()
    other.manualSignIn = true
    const cancelled = await load(server, other)
    await waitFor(() => cancelled.status()?.code === "signin-needed")
    const waiting = cancelled.runAction("sign-in")
    await waitFor(() => other.signInPending)
    await cancelled.runAction("sign-out")
    await waiting
    expect(noticesOf(cancelled)).toEqual([])
  })
})
