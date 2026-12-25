import type { MiddlewareHandler } from "hono"

import {
  requestContext,
  resolveTraceId,
  type RequestContext,
} from "~/lib/http/request-context"
import {
  captureBody,
  spine,
  spineBodies,
  spineOn,
  tapResponse,
} from "~/lib/http/spine"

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
    usage: {},
  }

  await requestContext.run(context, async () => {
    const body = spineBodies() ? await captureBody(c.req.raw) : undefined
    spine("request", () => ({
      method: c.req.method,
      path: c.req.path,
      headers: [...context.clientHeaders.keys()],
      userAgent: context.userAgent,
      ...(body === undefined ? {} : { body }),
    }))
    const startedAt = spineOn() ? performance.now() : 0
    await next()
    // For a stream this is when the headers go out, not when the body ends.
    // A handler that never produced a response has none to report: reading
    // `c.res` then would invent an empty 200.
    spine("response", () =>
      c.finalized ?
        {
          status: c.res.status,
          contentType: c.res.headers.get("content-type"),
          ms: Date.now() - context.startTime,
        }
      : { unfinalized: true, ms: Date.now() - context.startTime },
    )
    // Not HEAD: Hono drops the body it makes for one without cancelling it.
    // Not before the handler finalized: reading `c.res` then would answer 200.
    if (spineOn() && c.finalized && c.req.method !== "HEAD") {
      const tapped = tapResponse(c.res, "response.stream", startedAt)
      if (tapped !== c.res) c.res = tapped
    }
    // A Modelfile set to warn says what it changed in the client's request.
    const notes = context.modelfile?.notes ?? []
    if (notes.length > 0) {
      c.res.headers.set(MODELFILE_WARNING_HEADER, asciiHeader(notes.join("; ")))
    }
  })
}
