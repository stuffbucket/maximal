import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"

import { proxyErrorHandler } from "~/lib/errors/proxy-errors"
import { requestContext } from "~/lib/http/request-context"
import { sendProviderRequest } from "~/lib/http/send-request"
import { redactBody, spine } from "~/lib/http/spine"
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

/** Stream events are written once a clone of the body has been read: wait for them. */
const until = async (kind: string) => {
  for (let i = 0; i < 200; i++) {
    if (events().some((e) => e.kind === kind)) return
    await Bun.sleep(5)
  }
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

// One scope shares the sink-file setup across every spine seam.
// eslint-disable-next-line max-lines-per-function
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
    const echoed = await app.request("/echo?x=1", {
      method: "POST",
      headers: {
        "x-trace-id": "t-2",
        authorization: "Bearer CLIENT-SECRET",
        "x-api-key": "CLIENT-KEY",
      },
      body: JSON.stringify({ hello: "world" }),
    })
    await echoed.text()
    await until("response.stream")
    const all = events()
    const [request, response] = all
    expect(all.map((e) => e.kind)).toEqual([
      "request",
      "response",
      "response.stream",
    ])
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
    let forwarded: RequestInit | undefined
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      forwarded = init
      return Promise.resolve(
        new Response("{}", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
    }) as unknown as typeof fetch
    const sent = await sendProviderRequest(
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
    expect(await sent.text()).toBe("{}")
    await until("upstream.stream")
    const all = events()
    expect(all.map((e) => e.kind)).toEqual([
      "upstream.send",
      "upstream.recv",
      "upstream.stream",
    ])
    expect(all[2].data).toMatchObject({ chunks: 1, bytes: 2, outcome: "end" })
    expect(all[2].data).not.toHaveProperty("body")
    expect(all[0].data).toMatchObject({
      method: "POST",
      url: "https://example.test/v1/messages",
      headers: ["x-api-key"],
    })
    expect(all[1].data).toMatchObject({
      status: 200,
      contentType: "application/json",
    })
    // Tracing forwards exactly what an untraced call would.
    expect(forwarded?.method).toBe("POST")
    expect(forwarded?.body).toBe(JSON.stringify({ model: "m" }))
    expect(Object.keys(forwarded ?? {}).sort()).toEqual([
      "body",
      "headers",
      "method",
      "signal",
    ])
    const raw = fs.readFileSync(file, "utf8")
    expect(raw).not.toContain("PROVIDER-SECRET")
    expect(raw).not.toContain("QUERY-SECRET")
  })

  test("a streamed response is counted chunk by chunk and still reaches the client whole", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.get("/sse", () => {
      const encoder = new TextEncoder()
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const piece of ["data: a\n\n", "data: b\n\n", "data: c\n\n"]) {
            controller.enqueue(encoder.encode(piece))
            await Bun.sleep(5)
          }
          controller.close()
        },
      })
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      })
    })
    const res = await app.request("/sse")
    expect(await res.text()).toBe("data: a\n\ndata: b\n\ndata: c\n\n")
    await until("response.stream")
    const stream = events().find((e) => e.kind === "response.stream")
    expect(stream?.data).toMatchObject({
      chunks: 3,
      bytes: 27,
      outcome: "end",
      body: "data: a\n\ndata: b\n\ndata: c\n\n",
    })
    expect(Number(stream?.data?.ms)).toBeGreaterThanOrEqual(
      Number(stream?.data?.firstMs),
    )
  })

  test("a response body is cut at the limit and a stream that errors is noted", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    globalThis.fetch = (() =>
      Promise.resolve(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("x".repeat(70_000)))
            },
            async pull(controller) {
              await Bun.sleep(30)
              controller.error(new Error("boom"))
            },
          }),
        ),
      )) as unknown as typeof fetch
    const res = await sendProviderRequest(
      {
        name: "p",
        type: "anthropic",
        baseUrl: "https://example.test",
        apiKey: "k",
        authType: "x-api-key",
      },
      "https://example.test/v1/messages",
      { method: "POST", body: "{}" },
    )
    await res.text().catch(() => "")
    await until("upstream.stream")
    const stream = events().find((e) => e.kind === "upstream.stream")
    expect(stream?.data).toMatchObject({ bytes: 70_000, outcome: "Error" })
    expect(String(stream?.data?.body).length).toBeLessThan(65_536 + 40)
    expect(String(stream?.data?.body)).toContain("more not kept")
  })

  test("the tap reads no further than the caller does and a cancel reaches the source", async () => {
    process.env.MAXIMAL_SPINE = file
    let pulls = 0
    let cancelled = false
    const source = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulls++
          controller.enqueue(new TextEncoder().encode(`chunk ${pulls}`))
        },
        cancel() {
          cancelled = true
        },
      },
      { highWaterMark: 0 },
    )
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.get("/endless", () => new Response(source))
    const res = await app.request("/endless")
    const reader = res.body?.getReader()
    await reader?.read()
    await Bun.sleep(30)
    // One chunk read by the caller means one pulled from the source.
    expect(pulls).toBe(1)
    await reader?.cancel()
    expect(cancelled).toBe(true)
    await until("response.stream")
    expect(
      events().find((e) => e.kind === "response.stream")?.data,
    ).toMatchObject({ chunks: 1, outcome: "cancelled" })
  })

  test("a response whose body was already read comes back as it was", async () => {
    process.env.MAXIMAL_SPINE = file
    const used = new Response("spent")
    await used.text()
    globalThis.fetch = (() => Promise.resolve(used)) as unknown as typeof fetch
    const got = await sendProviderRequest(
      {
        name: "p",
        type: "anthropic",
        baseUrl: "https://example.test",
        apiKey: "k",
        authType: "x-api-key",
      },
      "https://example.test/x",
      { method: "GET" },
    )
    expect(got).toBe(used)
  })

  test("credential-looking JSON fields are blanked in captured bodies", () => {
    expect(
      redactBody(
        String.raw`{"access_token":"gho_abc","n":1,"refresh_token" : "r\"x","client_secret":"s","model":"m"}`,
      ),
    ).toBe(
      '{"access_token":"[redacted]","n":1,"refresh_token" : "[redacted]","client_secret":"[redacted]","model":"m"}',
    )
    // A value the size cut left unterminated, and a name written with escapes.
    expect(redactBody('{"model":"m","access_token":"gho_abcdef')).toBe(
      '{"model":"m","access_token":"[redacted]"',
    )
    expect(
      redactBody(String.raw`{"\u0074oken":"SECRET","\u006e":"keep"}`),
    ).toBe(String.raw`{"\u0074oken":"[redacted]","\u006e":"keep"}`)
    // Nested objects too, and a 64 KB body does not stall the regex.
    expect(redactBody('{"a":{"password":"p"}}')).toBe(
      '{"a":{"password":"[redacted]"}}',
    )
    const big = `{"x":"${'"a" '.repeat(1)}${"\\\\".repeat(30_000)}`
    const started = performance.now()
    redactBody(big)
    expect(performance.now() - started).toBeLessThan(500)
  })

  test("an upstream request body is redacted too", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    globalThis.fetch = (() =>
      Promise.resolve(new Response("{}"))) as unknown as typeof fetch
    await sendProviderRequest(
      {
        name: "p",
        type: "anthropic",
        baseUrl: "https://example.test",
        apiKey: "k",
        authType: "x-api-key",
      },
      "https://example.test/x",
      { method: "POST", body: '{"api_key":"sk-LEAK","model":"m"}' },
    )
    const raw = fs.readFileSync(file, "utf8")
    expect(raw).not.toContain("sk-LEAK")
    expect(raw).toContain("[redacted]")
  })

  test("status, status text and every header, duplicate cookies included, carry over", async () => {
    process.env.MAXIMAL_SPINE = file
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.get("/h", (c) => {
      c.header("set-cookie", "a=1", { append: true })
      c.header("set-cookie", "b=2", { append: true })
      c.header("x-custom", "yes")
      return c.text("hello", 202)
    })
    const res = await app.request("/h")
    expect(res.status).toBe(202)
    expect(res.headers.get("x-custom")).toBe("yes")
    expect(res.headers.getSetCookie()).toEqual(["a=1", "b=2"])
    expect(await res.text()).toBe("hello")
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

  test("off, the upstream response and the fetch promise pass through untouched", async () => {
    const response = new Response("{}")
    const pending = Promise.resolve(response)
    let forwarded: RequestInit | undefined
    globalThis.fetch = ((_url: string, init?: RequestInit) => {
      forwarded = init
      return pending
    }) as unknown as typeof fetch
    const config = {
      name: "p",
      type: "anthropic" as const,
      baseUrl: "https://example.test",
      apiKey: "k",
      authType: "x-api-key" as const,
    }
    expect(await sendProviderRequest(config, "https://example.test/x")).toBe(
      response,
    )
    expect(fs.existsSync(file)).toBe(false)
    // Maximal-internal fields never reach upstream `fetch`.
    expect(Object.keys(forwarded ?? {}).sort()).toEqual(["headers", "signal"])
  })

  test("an existing sink file is made owner-only too", () => {
    fs.writeFileSync(file, "", { mode: 0o644 })
    fs.chmodSync(file, 0o644)
    process.env.MAXIMAL_SPINE = file
    spine("route", { flow: "x" })
    expect(fs.statSync(file).mode & 0o077).toBe(0)
  })

  test("one huge body chunk is cut, not decoded whole", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode("y".repeat(10 * 1024 * 1024)),
        )
        controller.close()
      },
    })
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.post("/ok", (c) => c.json({ ok: true }))
    await app.request(
      new Request("http://localhost/ok", {
        method: "POST",
        body,
        duplex: "half",
      }),
    )
    const text = String(events()[0]?.data?.body)
    expect(text.length).toBeLessThan(65 * 1024 + 32)
    expect(text).toContain("more not read")
  })

  test("the file is created owner-only", () => {
    process.env.MAXIMAL_SPINE = file
    spine("route", { flow: "x" })
    expect(fs.statSync(file).mode & 0o077).toBe(0)
  })

  test("a request body that errors does not fail the request", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.post("/ok", (c) => c.json({ ok: true }))
    const body = new ReadableStream({
      start: (controller) => controller.error(new Error("socket reset")),
    })
    const response = await app.request(
      new Request("http://localhost/ok", {
        method: "POST",
        body,
        duplex: "half",
      }),
    )
    expect(response.status).toBe(200)
    await response.text()
    await until("response.stream")
    expect(events().map((e) => e.kind)).toEqual([
      "request",
      "response",
      "response.stream",
    ])
  })

  test("a large request body is cut near the limit, not buffered whole", async () => {
    process.env.MAXIMAL_SPINE = file
    process.env.MAXIMAL_SPINE_BODIES = "1"
    const chunk = new TextEncoder().encode("x".repeat(16 * 1024))
    let pulled = 0
    const body = new ReadableStream({
      pull(controller) {
        if (pulled++ >= 2048) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const app = new Hono()
    app.use(traceIdMiddleware)
    app.post("/ok", (c) => c.json({ ok: true }))
    const response = await app.request(
      new Request("http://localhost/ok", {
        method: "POST",
        body,
        duplex: "half",
      }),
    )
    expect(response.status).toBe(200)
    const [request] = events()
    const text = String(request.data?.body)
    expect(text.length).toBeLessThan(70 * 1024)
    expect(text).toContain("more not read")
    expect(pulled).toBeLessThan(100)
  })

  test("the error handler records the error and still answers", async () => {
    process.env.MAXIMAL_SPINE = file
    const app = new Hono()
    app.onError(proxyErrorHandler("anthropic"))
    app.get("/boom", () => {
      throw new Error("kaboom")
    })
    const response = await app.request("/boom")
    expect(response.status).toBeGreaterThanOrEqual(400)
    const [event] = events()
    expect(event.kind).toBe("error")
    expect(event.data).toMatchObject({ wire: "anthropic", message: "kaboom" })
  })
})
