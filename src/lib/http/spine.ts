/**
 * The request spine: one JSONL event per seam a request crosses (client in,
 * route chosen, upstream out and back, error, client out), each with the trace
 * ID, two clocks and the call stack at that moment. Off unless
 * `MAXIMAL_SPINE=<file>` is set, and then it only appends to that file, one
 * synchronous write per event.
 *
 * It exists so a later process can line a request up against a sampled
 * profile and walk through it. Credentials never go in: events carry header
 * names, never values, and URLs without their query. The file is created
 * owner-only. Bodies, request and response, are added only when
 * `MAXIMAL_SPINE_BODIES=1`, and then verbatim, as are error messages and the client's `User-Agent`: treat the file
 * as sensitive.
 */

import { appendFileSync, chmodSync, existsSync } from "node:fs"
import { z } from "zod"

import { requestContext } from "~/lib/http/request-context"

export type SpineKind =
  | "request"
  | "route"
  | "upstream.send"
  | "turn"
  | "upstream.recv"
  | "upstream.stream"
  | "upstream.error"
  | "error"
  | "response"
  | "response.stream"

type SpineData = Record<string, unknown>

const STACK_DEPTH = 40
const BODY_LIMIT = 64 * 1024
/** How long a request body is waited for before the handler runs without it. */
const CAPTURE_MS = 1000

/** Sink files already made owner-only this run. */
const restricted = new Set<string>()

const sinkPath = (): string | undefined =>
  process.env.MAXIMAL_SPINE || undefined

/** Whether the spine is on. Call sites that would otherwise allocate check this first. */
export const spineOn = (): boolean => sinkPath() !== undefined

/** Whether request and response bodies are added to events. */
export const spineBodies = (): boolean =>
  spineOn() && process.env.MAXIMAL_SPINE_BODIES === "1"

/** A body cut to a size a log line can carry. */
export function clipBody(raw: string): string {
  const text = redactBody(raw)
  return text.length > BODY_LIMIT ?
      `${text.slice(0, BODY_LIMIT)}…[${text.length - BODY_LIMIT} more chars]`
    : text
}

/**
 * The start of a request's body, read from a clone and never past `BODY_LIMIT`
 * (a large or endless upload is not buffered) and never for more than
 * `CAPTURE_MS` (a stalled upload does not hold the handler back), or undefined
 * if the body cannot be read. A failure here must not fail the request.
 */
export async function captureBody(
  request: Request,
): Promise<string | undefined> {
  try {
    const reader = request.clone().body?.getReader()
    if (!reader) return undefined
    const parts: Array<Uint8Array> = []
    let bytes = 0
    let finished = false
    const deadline = performance.now() + CAPTURE_MS
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<"late">((resolve) => {
      timer = setTimeout(() => resolve("late"), CAPTURE_MS)
    })
    try {
      // The clock is checked here as well as raced: reads that are always
      // ready never let the timer fire.
      while (bytes < BODY_LIMIT && performance.now() < deadline) {
        const chunk = await Promise.race([reader.read(), late])
        if (chunk === "late") break
        if (chunk.done) {
          finished = true
          break
        }
        // Keep only what fits: one huge chunk must not be decoded whole.
        const part = bytesOf(chunk.value)
        if (!part?.length) continue
        parts.push(copyOf(part, BODY_LIMIT - bytes))
        bytes += part.length
      }
    } finally {
      clearTimeout(timer)
      // Not awaited: a tee branch's cancel settles only once the request's own
      // branch is done too. Cancelling stops the clone from queuing the rest,
      // and on a failure it frees the original body to be cancelled.
      if (!finished) void reader.cancel().catch(() => {})
    }
    const text = redactBody(new TextDecoder().decode(Buffer.concat(parts)))
    return finished && bytes <= BODY_LIMIT ? text : `${text}…[more not read]`
  } catch {
    return undefined
  }
}

/** The first `limit` bytes as a copy, so a kept piece never pins its whole chunk (a `Buffer`'s own `slice` is a view). */
const copyOf = (part: Uint8Array, limit: number): Uint8Array =>
  new Uint8Array(part.subarray(0, limit))

/** The bytes of a chunk a body stream carries, or undefined for a type that is not bytes. */
function bytesOf(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return value
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value))
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  if (typeof value === "string") return new TextEncoder().encode(value)
  return undefined
}

const SECRET_NAME = /token|secret|password|api[_-]?key|authorization/i
const JSON_PAIR = /("(?:[^"\\]|\\.)*"\s*:\s*)"(?:[^"\\]|\\.)*(?:"|$)/g

/**
 * A captured body with the value of every JSON field named like a credential
 * blanked, including a value that the size cut left unterminated and a name
 * written with escapes. Best effort: it reads the text, not the JSON.
 */
export function redactBody(text: string): string {
  return text.replaceAll(JSON_PAIR, (pair: string, key: string) => {
    const name = key.slice(key.indexOf('"') + 1, key.lastIndexOf('"'))
    const plain =
      name.includes("\\") ?
        (() => {
          try {
            return z.string().parse(JSON.parse(`"${name}"`))
          } catch {
            return name
          }
        })()
      : name
    return SECRET_NAME.test(plain) ? `${key}"[redacted]"` : pair
  })
}

/**
 * The same response with its body passed through a counter, which says how the
 * body went: chunk and byte counts, when the first chunk and the last arrived,
 * how it ended, and with bodies on the first `BODY_LIMIT` bytes. The bytes flow
 * through untouched and a slow reader or a cancel acts on the upstream exactly
 * as before; only the `Response` object is new (status, status text and headers
 * carry over). A response with no body, or one already read or locked, comes back as
 * it was. The caller checks `spineOn()` first.
 */
export function tapResponse(
  response: Response,
  kind: "upstream.stream" | "response.stream",
  startedAt: number,
): Response {
  if (!response.body || response.bodyUsed || response.body.locked)
    return response
  const keep = spineBodies()
  const parts: Array<Uint8Array> = []
  let kept = 0
  let chunks = 0
  let bytes = 0
  let firstMs: number | undefined
  let done = false
  const finish = (outcome: string) => {
    if (done) return
    done = true
    spine(kind, () => ({
      chunks,
      bytes,
      ...(firstMs === undefined ? {} : { firstMs }),
      ms: Math.round(performance.now() - startedAt),
      outcome,
      ...(keep ?
        {
          body: redactBody(
            `${new TextDecoder().decode(Buffer.concat(parts))}${bytes > BODY_LIMIT ? "…[more not kept]" : ""}`,
          ),
        }
      : {}),
    }))
  }
  const reader = response.body.getReader()
  // Pull-driven with no read-ahead, so a slow reader holds the upstream back
  // and a cancel reaches it, exactly as without the tap.
  const counted = new ReadableStream<unknown>(
    {
      async pull(controller) {
        let chunk
        try {
          chunk = await reader.read()
        } catch (error) {
          finish(error instanceof Error ? error.name : "error")
          controller.error(error)
          return
        }
        if (chunk.done) {
          finish("end")
          controller.close()
          return
        }
        // Whatever the source produced goes through as it came; counting never
        // throws, whatever the chunk type (Bun also streams strings).
        const value: unknown = chunk.value
        try {
          const part = bytesOf(value)
          firstMs ??= Math.round(performance.now() - startedAt)
          chunks++
          if (part) {
            bytes += part.length
            if (keep && kept < BODY_LIMIT) {
              parts.push(copyOf(part, BODY_LIMIT - kept))
              kept += part.length
            }
          }
        } catch {
          // A tracing failure must never break the body it counts.
        }
        controller.enqueue(value)
      },
      cancel(reason) {
        finish("cancelled")
        return reader.cancel(reason)
      },
    },
    { highWaterMark: 0 },
  )
  return new Response(counted, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

/** The URL without its query or fragment, which may carry keys. */
export function spineUrl(url: string): string {
  const parsed = URL.parse(url)
  return parsed ? `${parsed.origin}${parsed.pathname}` : url.split("?")[0]
}

function captureStack(): Array<string> {
  const saved = Error.stackTraceLimit
  Error.stackTraceLimit = STACK_DEPTH + 4
  const raw = new Error().stack ?? ""
  Error.stackTraceLimit = saved
  const frames: Array<string> = []
  for (const line of raw.split("\n").slice(1)) {
    const text = line.trim().replace(/^at /, "")
    if (text.includes("lib/http/spine.ts")) continue
    // Keep the path from `src/` or `tests/` down; the machine's prefix is noise.
    frames.push(
      text
        .replace(/\(?\/[^()]*?\/((?:src|tests)\/[^():]+)/, "($1")
        .replace(/\(?\/[^()]*\/(node_modules\/)/, "($1"),
    )
  }
  return frames.slice(0, STACK_DEPTH)
}

/**
 * Record one event. `data` may be a function so that nothing is built when the
 * spine is off.
 */
export function spine(kind: SpineKind, data?: SpineData | (() => SpineData)) {
  const path = sinkPath()
  if (!path) return
  try {
    if (!restricted.has(path)) {
      // `mode` below covers a new file; this covers one that already exists.
      if (existsSync(path)) chmodSync(path, 0o600)
      restricted.add(path)
    }
    // Written straight away: a buffer would need a timer and an exit hook,
    // and `bun test` runs neither reliably.
    appendFileSync(
      path,
      JSON.stringify({
        t: performance.now(),
        wall: Date.now(),
        trace: requestContext.getStore()?.traceId ?? null,
        kind,
        data: typeof data === "function" ? data() : data,
        stack: captureStack(),
      }) + "\n",
      // The file can hold prompts when bodies are on: owner-only.
      { mode: 0o600 },
    )
  } catch {
    // A tracing failure must never break the request it describes.
  }
}
