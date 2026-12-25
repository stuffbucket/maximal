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
 * owner-only. Bodies are added only when `MAXIMAL_SPINE_BODIES=1`, and then
 * verbatim, as are error messages and the client's `User-Agent`: treat the file
 * as sensitive.
 */

import { appendFileSync, chmodSync, existsSync } from "node:fs"
import { z } from "zod"

import { requestContext } from "~/lib/http/request-context"

export type SpineKind =
  | "request"
  | "route"
  | "upstream.send"
  | "upstream.recv"
  | "upstream.error"
  | "error"
  | "response"

type SpineData = Record<string, unknown>

const STACK_DEPTH = 40
const BODY_LIMIT = 64 * 1024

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
export function clipBody(text: string): string {
  return text.length > BODY_LIMIT ?
      `${text.slice(0, BODY_LIMIT)}…[${text.length - BODY_LIMIT} more chars]`
    : text
}

/**
 * The start of a request's body, read from a clone and never past `BODY_LIMIT`
 * (a large or endless upload is not buffered), or undefined if the body cannot
 * be read. A failure here must not fail the request.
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
    while (bytes < BODY_LIMIT) {
      const chunk = await reader.read()
      if (chunk.done) {
        finished = true
        break
      }
      // Keep only what fits: one huge chunk must not be decoded whole.
      const part = z.instanceof(Uint8Array).parse(chunk.value)
      parts.push(part.subarray(0, BODY_LIMIT - bytes))
      bytes += part.length
    }
    // Not awaited: a tee branch's cancel settles only once the request's own
    // branch is done too. Cancelling stops the clone from queuing the rest.
    if (!finished) void reader.cancel().catch(() => {})
    const text = new TextDecoder().decode(Buffer.concat(parts))
    return finished && bytes <= BODY_LIMIT ? text : `${text}…[more not read]`
  } catch {
    return undefined
  }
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
