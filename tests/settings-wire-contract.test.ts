import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"

import {
  AccountRemoveResponse,
  AccountSwitchResponse,
  ApiKeysListResponse,
  GhUseResponse,
  OkResponse,
} from "~/lib/config/settings-types"

import { createMockBackend } from "../scripts/ui-harness-api"

const REPO_ROOT = resolve(import.meta.dir, "..")

function source(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), "utf8")
}

function between(text: string, start: string, end: string): string {
  const startIndex = text.indexOf(start)
  const endIndex = text.indexOf(end, startIndex)
  expect(startIndex).toBeGreaterThanOrEqual(0)
  expect(endIndex).toBeGreaterThan(startIndex)
  return text.slice(startIndex, endIndex)
}

async function responseJson(response: Response | null): Promise<unknown> {
  expect(response).not.toBeNull()
  if (!response) throw new Error("Expected the harness to handle this request")
  expect(response.ok).toBe(true)
  return await response.json()
}

describe("Settings wire contracts", () => {
  test("the shell imports payloads instead of redeclaring them", () => {
    const client = source("shell/src/proxy/client.ts")
    const wire = source("src/lib/config/settings-types.ts")

    for (const name of [
      "AccountKeyRequest",
      "AccountRemoveResponse",
      "AccountSwitchResponse",
      "ActiveApiClientsResponse",
      "ApiKeyCreateRequest",
      "ApiKeyEnforcementRequest",
      "ApiKeyUpdateRequest",
      "AppToggleRequest",
      "ClaudeCodeInstallRequest",
      "ClaudeCodeToggleRequest",
      "ClaudeDesktopToggleRequest",
      "CodexToggleRequest",
      "GhCliStatus",
      "GhUseRequest",
      "GhUseResponse",
      "OkResponse",
    ]) {
      expect(wire).toContain(`export const ${name}`)
      expect(client).toContain(`${name},`)
    }

    for (const staleName of [
      "AuthSignOutResponse",
      "GhCliStatus",
      "GhUseResponse",
      "AccountSwitchResponse",
      "AccountRemoveResponse",
      "ActiveApiClient",
      "ActiveApiClientsResponse",
    ]) {
      expect(client).not.toMatch(
        new RegExp(`(?:interface|type)\\s+${staleName}\\b`),
      )
    }

    const endpoints = between(client, "type Endpoint =", "type EndpointKind")
    expect(endpoints).not.toMatch(/body:\s*\{/)

    const responses = between(
      client,
      "interface ResponseFor",
      "interface ApiOptions",
    )
    expect(responses).not.toMatch(/:\s*\{\s*ok:/)
  })

  test("the harness returns the same mutation responses as production", async () => {
    const backend = createMockBackend("signed-in")

    const enforcement = await responseJson(
      await backend.handle(
        new Request("http://harness/settings/api/api-keys/enforce", {
          method: "PATCH",
          body: JSON.stringify({ enforce: true }),
        }),
      ),
    )
    expect(ApiKeysListResponse.parse(enforcement).enforcing).toBe(true)

    const ghUse = await responseJson(
      await backend.handle(
        new Request("http://harness/settings/api/gh/use", {
          method: "POST",
          body: JSON.stringify({ login: "octocat", host: "github.com" }),
        }),
      ),
    )
    expect(GhUseResponse.parse(ghUse)).toEqual({
      ok: true,
      login: "octocat",
      host: "github.com",
    })

    const accountSwitch = await responseJson(
      await backend.handle(
        new Request("http://harness/settings/api/accounts/switch", {
          method: "POST",
          body: JSON.stringify({ key: "hubot@github.com" }),
        }),
      ),
    )
    expect(AccountSwitchResponse.parse(accountSwitch)).toEqual({
      ok: true,
      key: "hubot@github.com",
    })

    const accountRemove = await responseJson(
      await backend.handle(
        new Request("http://harness/settings/api/accounts/remove", {
          method: "POST",
          body: JSON.stringify({ key: "octocat@github.com" }),
        }),
      ),
    )
    expect(AccountRemoveResponse.parse(accountRemove)).toEqual({
      ok: true,
      key: "octocat@github.com",
      was_active: true,
    })

    const signOut = await responseJson(
      await backend.handle(
        new Request("http://harness/settings/api/auth/github/sign-out", {
          method: "POST",
        }),
      ),
    )
    expect(OkResponse.parse(signOut)).toEqual({ ok: true })
  })
})
