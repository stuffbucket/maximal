import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Hono } from "hono"

import { state } from "~/lib/runtime-state/state"
import { messageRoutes } from "~/routes/messages/route"
import { providerMessageRoutes } from "~/routes/provider/messages/route"

// Subpaths the messages routes don't serve answer in Anthropic's envelope.
// Claude Code sends some under `/v1/messages/` from 2027-01-05 and reads a
// plain-text 404 as an unparseable error.

const originalGithubToken = state.githubToken

beforeEach(() => {
  state.githubToken = "test-github-token"
})

afterEach(() => {
  state.githubToken = originalGithubToken
})

function app(): Hono {
  const hono = new Hono()
  hono.route("/v1/messages", messageRoutes)
  hono.route("/:provider/v1/messages", providerMessageRoutes)
  return hono
}

const UNSERVED: ReadonlyArray<readonly [string, string]> = [
  ["POST", "/v1/messages/evaluate_safeguards"],
  ["POST", "/v1/messages/batches"],
  ["GET", "/v1/messages/batches"],
  ["GET", "/v1/messages/batches/msgbatch_1/results"],
  ["POST", "/v1/messages/"],
  ["GET", "/v1/messages"],
  ["GET", "/v1/messages/count_tokens"],
  ["POST", "/copilot/v1/messages/evaluate_safeguards"],
  ["GET", "/copilot/v1/messages"],
]

describe("unserved /v1/messages subpaths", () => {
  for (const [method, path] of UNSERVED) {
    test(`${method} ${path} answers Anthropic's 404`, async () => {
      const response = await app().request(path, {
        method,
        headers: { "content-type": "application/json" },
        ...(method === "POST" ? { body: "{}" } : {}),
      })

      expect(response.status).toBe(404)
      expect(response.headers.get("x-should-retry")).toBe("false")
      expect(await response.json()).toEqual({
        type: "error",
        error: {
          type: "not_found_error",
          message: `Maximal doesn't serve ${method} ${path}.`,
        },
      })
    })
  }

  test("count_tokens still reaches its handler", async () => {
    const response = await app().request("/v1/messages/count_tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "claude-sonnet-5.5",
        messages: [{ role: "user", content: "hello" }],
      }),
    })

    expect(response.status).toBe(200)
    expect(await response.json()).toHaveProperty("input_tokens")
  })
})
