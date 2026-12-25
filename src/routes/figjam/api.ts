/**
 * `/figjam/api/*`: the bridge's HTTP API for the `figjam` CLI and other local
 * tools, forwarded to the bridge of the Maximal profile that serves it. The
 * route is the one way in: the bridge's port is not part of it, and when this
 * profile's bridge is not serving the answer is 503, never a different bridge.
 */

import type { Context } from "hono"

import consola from "consola"
import { z } from "zod"

import type { FigjamProfile } from "~/lib/figjam/profile"

import { isLoopbackAddress } from "~/lib/auth/request-auth"

/** The bridge HTTP paths the CLI and local tools may reach; the panel's `/plugin` socket is never one of them. */
const BRIDGE_API_PATH = /^\/(?:status|tools?|changes|claims|pair|chats)(?:\/|$)/

const statusBody = z.looseObject({
  bridge: z.looseObject({}).optional(),
})

const BRIDGE_API_PREFIX = "/figjam/api"

function unavailable(c: Context, reason: string): Response {
  return c.json(
    {
      error: {
        type: "unavailable",
        code: "FIGJAM_BRIDGE_UNAVAILABLE",
        message: `The FigJam bridge of this Maximal profile is not available (${reason}). Nothing was sent to any other bridge.`,
      },
      reason,
    },
    503,
  )
}

/**
 * Forwards one HTTP call to this profile's own bridge. The caller's
 * `Authorization` header is passed on untouched: the bridge's admin token
 * (kept in this profile's data directory) is what authorizes the call, so a
 * caller that doesn't hold it is refused by the bridge, not by a weaker check
 * here. The bridge's port never appears in the request, the answer or errors.
 */
async function forwardToBridge(
  c: Context,
  target: { port: number; profile: FigjamProfile; send: typeof fetch },
): Promise<Response> {
  const { port, profile, send } = target
  const incoming = new URL(c.req.url)
  const upstreamPath = incoming.pathname.slice(BRIDGE_API_PREFIX.length)
  if (!BRIDGE_API_PATH.test(upstreamPath)) return c.notFound()
  const headers = new Headers()
  for (const name of ["authorization", "content-type"]) {
    const value = c.req.header(name)
    if (value !== undefined) headers.set(name, value)
  }
  const hasBody = c.req.method !== "GET" && c.req.method !== "HEAD"
  let upstream: Response
  try {
    upstream = await send(
      `http://127.0.0.1:${port}${upstreamPath}${incoming.search}`,
      {
        method: c.req.method,
        headers,
        body: hasBody ? await c.req.arrayBuffer() : undefined,
        redirect: "error",
        signal: c.req.raw.signal,
      },
    )
  } catch (error) {
    consola.warn(
      `figjam: the bridge did not answer an API call: ${String(error)}`,
    )
    return unavailable(c, "unavailable")
  }
  const contentType = upstream.headers.get("content-type")
  const outHeaders = new Headers()
  if (contentType) outHeaders.set("content-type", contentType)
  if (
    upstreamPath === "/status"
    && c.req.method === "GET"
    && contentType?.includes("json")
  ) {
    // The bridge's own port is private: it is not part of what Maximal answers.
    const { bridge, ...rest } = statusBody.parse(await upstream.json())
    const { port: _port, preferredPort: _preferred, ...shown } = bridge ?? {}
    const body = bridge ? { ...rest, bridge: shown } : rest
    return c.json(
      {
        ...body,
        route: {
          via: "maximal",
          profile: { kind: profile.kind, id: profile.id },
        },
      },
      upstream.status as 200,
    )
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  })
}

/** What the route knows of the profile's bridge (`BridgeAvailability` in route.ts). */
export type BridgeApiState =
  | { available: true; port: number }
  | { available: false; reason: string }

export interface BridgeApiRequest {
  getRequestIp: (c: Context) => string | null
  state: BridgeApiState
  profile: FigjamProfile
  send: typeof fetch
}

/** Local tools only: no remote caller, and no browser origin at all (the panel uses its socket, not this). */
export function handleBridgeApi(
  c: Context,
  { getRequestIp, state, profile, send }: BridgeApiRequest,
): Response | Promise<Response> {
  if (!isLoopbackAddress(getRequestIp(c))) return c.notFound()
  const origin = c.req.header("origin")
  if (origin !== undefined) {
    consola.warn(
      `figjam: refused an API call from origin ${origin}; the FigJam API is for local tools`,
    )
    return c.json(
      {
        error: {
          type: "forbidden",
          code: "ORIGIN_REJECTED",
          message: "Cross-origin requests are not allowed.",
        },
      },
      403,
    )
  }
  if (!state.available) return unavailable(c, state.reason)
  return forwardToBridge(c, { port: state.port, profile, send })
}
