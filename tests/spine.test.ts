import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"

import { requestContext } from "~/lib/http/request-context"
import { sendProviderRequest } from "~/lib/http/send-request"
import { spine } from "~/lib/http/spine"
import { traceIdMiddleware } from "~/lib/http/trace"

const realFetch = globalThis.fetch
let dir = ""
let file = ""

const eventSchema = z.object({
  t: z.number(),
  wall: z.number(),
  trace: z.string().nullable(),
  kind: z.string(),
  data: z.record(z.string(), z.unknown()).nullable(),
  stack: z.array(z.string()),
})

const events = () => {
  if (!fs.existsSync(file)) return []
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => eventSchema.parse(JSON.parse(line)))
}

beforeEach(() => {
  delete process.env.MAXIMAL_SPINE
  delete process.env.MAXIMAL_SPINE_BODIES
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "spine-test-"))
  file = path.join(dir, "spine.jsonl")
})

afterEach(() => {
  delete process.env.MAXIMAL_SPINE
  delete process.env.MAXIMAL_SPINE_BODIES
  globalThis.fetch = realFetch
  fs.rmSync(dir, { recursive: true, force: true })
})

describe("spine", () => {
  test("does nothing and builds nothing when MAXIMAL_SPINE is unset", () => {
    let built = false
    spine("route", () => {
      built = true
      return { flow: "x" }
    })
    expect(built).toBe(false)
    expect(fs.existsSync(file)).toBe(false)
  })

  test("records the trace id, both clocks, the data and a src stack", () => {
    process.env.MAXIMAL_SPINE = file
    requestContext.run(
      {
        traceId: "t-1",
        startTime: Date.now(),
        clientHeaders: new Headers(),
        userAgent: "",
        sessionAffinity: undefined,
        usage: {},
      },
      () => spine("route", { flow: "messages-api" }),
    )
    const [event] = events()
    expect(event.trace).toBe("t-1")
    expect(event.kind).toBe("route")
    expect(event.data).toEqual({ flow: "messages-api" })
    const { stack } = event
    expect(stack.length).toBeGreaterThan(0)
    expect(stack.join("\n")).toContain("tests/spine.test.ts")
    expect(stack.join("\n")).not.toContain("lib/http/spine.ts")
  })

  test("the trace middleware records the request and the response", async () => {
    process.env.MAXIMAL_SPINE = file
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.post("/echo", (c) => c.json({ ok: true }, 201))
    await app.request("/echo?x=1", {
      method: "POST",
      headers: {
        "x-trace-id": "t-2",
        authorization: "Bearer CLIENT-SECRET",
        "x-api-key": "CLIENT-KEY",
      },
      body: JSON.stringify({ hello: "world" }),
    })
    const all = events()
    const [request, response] = all
    expect(all.map((e) => e.kind)).toEqual(["request", "response"])
    expect(request.trace).toBe("t-2")
    expect(request.data).toMatchObject({ method: "POST", path: "/echo" })
    expect(response.data).toMatchObject({ status: 201 })
    // Credentials never reach the file, and bodies are off unless asked for.
    const raw = fs.readFileSync(file, "utf8")
    expect(raw).not.toContain("CLIENT-SECRET")
    expect(raw).not.toContain("CLIENT-KEY")
    expect(raw).not.toContain("hello")
  })

  test("MAXIMAL_SPINE_BODIES adds the client request body", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.post("/echo", async (c) => c.json(await c.req.json()))
    await app.request("/echo", {
      method: "POST",
      body: JSON.stringify({ hello: "world" }),
    })
    const [request] = events()
    expect(request.data?.body).toContain("hello")
  })

  test("the upstream send records names of headers, never values", async () => {
    process.env.MAXIMAL_SPINE = file
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )) as unknown as typeof fetch
    await sendProviderRequest(
      {
        name: "p",
        type: "anthropic",
        baseUrl: "https://example.test",
        apiKey: "PROVIDER-SECRET",
        authType: "x-api-key",
      },
      "https://example.test/v1/messages?key=QUERY-SECRET",
      { method: "POST", body: JSON.stringify({ model: "m" }) },
    )
    const all = events()
    expect(all.map((e) => e.kind)).toEqual(["upstream.send", "upstream.recv"])
    expect(all[0].data).toMatchObject({
      method: "POST",
      url: "https://example.test/v1/messages",
      headers: ["x-api-key"],
    })
    expect(all[1].data).toMatchObject({
      status: 200,
      contentType: "application/json",
    })
    const raw = fs.readFileSync(file, "utf8")
    expect(raw).not.toContain("PROVIDER-SECRET")
    expect(raw).not.toContain("QUERY-SECRET")
  })

  test("a failed upstream fetch is recorded and still thrown", async () => {
    process.env.MAXIMAL_SPINE = file
    globalThis.fetch = (() =>
      Promise.reject(new Error("boom"))) as unknown as typeof fetch
    const config = {
      name: "p",
      type: "anthropic" as const,
      baseUrl: "https://example.test",
      apiKey: "k",
      authType: "x-api-key" as const,
    }
    expect(
      sendProviderRequest(config, "https://example.test/x"),
    ).rejects.toThrow("boom")
    await Promise.resolve()
    await Bun.sleep(5)
    const kinds = events().map((e) => e.kind)
    expect(kinds).toEqual(["upstream.send", "upstream.error"])
  })
})
