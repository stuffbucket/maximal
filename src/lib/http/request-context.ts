import type { z } from "zod"

import { AsyncLocalStorage } from "node:async_hooks"

import type { SessionWindowSource } from "~/lib/token-usage/sessions-schema"

/** Where a request's context-window numbers came from. */
export type WindowSource = z.infer<typeof SessionWindowSource>

/** The context window a request ran under. `null` means unknown. */
export interface RequestContextWindow {
  windowTokens: number | null
  ceilingTokens: number | null
  compactAtTokens: number | null
  source: WindowSource
}

/**
 * Per-request usage metadata, filled in as the request moves through
 * middleware and handlers and read back when its token usage is recorded.
 */
export interface RequestUsageMeta {
  apiKeyLabel?: string | null
  sessionId?: string
  model?: string
  cacheTtlS?: number
  cacheTtlRequested?: boolean
  isCompact?: boolean
  context?: RequestContextWindow
}

export interface RequestContext {
  traceId: string
  startTime: number
  /** The client's request headers, as received. Read one with
   *  {@link clientHeader}; never copy the set upstream, since it carries the
   *  client's own credentials (`x-api-key`, `authorization`). */
  clientHeaders?: Headers
  userAgent: string
  sessionAffinity: string | undefined
  parentSessionId: string | undefined
  usage: RequestUsageMeta
  /** When this request stops waiting for Copilot, set by its first hold
   *  (`copilotHoldDeadline`): one window per request, however often it waits. */
  copilotHoldDeadlineMs?: number
  /** Set when a person let this request through a budget rule that was
   *  holding it: the budget gate lets it pass. */
  budgetCleared?: boolean
  /** Set when a Modelfile serves this request: what its `on_unsupported`
   *  says to do with a setting the model can't take, and the notes a `warn`
   *  file sends back in the `Maximal-Modelfile-Warning` header. */
  modelfile?: {
    policy: "drop" | "warn" | "error"
    notes: Array<string>
    /** The sampling settings the file applied: a refusal retry drops only
     *  these, never a field the client sent on its own. */
    applied: Array<"temperature" | "top_p" | "top_k" | "seed" | "stop">
  }
}

const TRACE_ID_MAX_LENGTH = 64
const TRACE_ID_PATTERN = /^\w[\w.-]*$/

const asyncLocalStorage = new AsyncLocalStorage<RequestContext>()

export const requestContext = {
  getStore: () => asyncLocalStorage.getStore(),
  run: <T>(context: RequestContext, callback: () => T) =>
    asyncLocalStorage.run(context, callback),
}

/**
 * A header the client sent on the current request, trimmed, or `undefined`
 * when it is absent or blank (and outside a request). An upstream builder
 * forwards a client value by name and keeps its own default beside the call:
 * `clientHeader("anthropic-version") ?? ANTHROPIC_API_VERSION`.
 */
export function clientHeader(name: string): string | undefined {
  const value = asyncLocalStorage.getStore()?.clientHeaders?.get(name)?.trim()
  return value || undefined
}

/** Record usage metadata on the current request; a no-op outside one. */
export function setRequestUsage(meta: Partial<RequestUsageMeta>): void {
  const store = asyncLocalStorage.getStore()
  if (store) Object.assign(store.usage, meta)
}

export function generateTraceId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 8)
  return `${timestamp}-${random}`
}

export function resolveTraceId(traceId: string | null | undefined): string {
  const candidate = traceId?.trim()

  if (
    !candidate
    || candidate.length > TRACE_ID_MAX_LENGTH
    || !TRACE_ID_PATTERN.test(candidate)
  ) {
    return generateTraceId()
  }

  return candidate
}
