import type { MiddlewareHandler } from "hono"

import {
  requestContext,
  resolveTraceId,
  type RequestContext,
} from "~/lib/http/request-context"

/** The response header a Modelfile set to `on_unsupported warn` adds. */
export const MODELFILE_WARNING_HEADER = "Maximal-Modelfile-Warning"

/** Header values must be visible ASCII. */
function asciiHeader(text: string): string {
  return text.replaceAll(/[^\x20-\x7E]/g, "?")
}

export const traceIdMiddleware: MiddlewareHandler = async (c, next) => {
  const traceId = resolveTraceId(c.req.header("x-trace-id"))

  c.header("x-trace-id", traceId)

  const context: RequestContext = {
    traceId,
    startTime: Date.now(),
    clientHeaders: new Headers(c.req.raw.headers),
    userAgent: c.req.header("user-agent") || "",
    sessionAffinity: c.req.header("x-session-affinity"),
    parentSessionId: c.req.header("x-parent-session-id"),
    usage: {},
  }

  await requestContext.run(context, async () => {
    await next()
    // A Modelfile set to warn says what it changed in the client's request.
    const notes = context.modelfile?.notes ?? []
    if (notes.length > 0) {
      c.res.headers.set(MODELFILE_WARNING_HEADER, asciiHeader(notes.join("; ")))
    }
  })
}
