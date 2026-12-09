import consola from "consola"

import type { Model } from "~/services/copilot/get-models"

import { getConfiguredAnthropicApiKey } from "~/lib/config/config"
import { GITHUB_API_TIMEOUT_MS } from "~/lib/http/http-timeouts"
import { sendRequest } from "~/lib/http/send-request"
import { cacheModels } from "~/lib/platform/utils"

import { ANTHROPIC_API_VERSION } from "./anthropic-types"

/**
 * Context windows learned from a provider when Copilot's catalog leaves a
 * model's limits blank, by Copilot model id.
 */
const learnedWindows = new Map<string, number>()
let learnedVersion = 0

/** Changes whenever a provider teaches a new context window, so results
 *  computed from the old windows can be recomputed. */
export function contextLookupVersion(): number {
  return learnedVersion
}

/**
 * The context a model can take, in tokens: the lower of Copilot's stated
 * context window and its prompt limit (Copilot rejects a longer prompt even
 * when the window is larger), else one learned from a provider.
 */
export function contextWindowOf(model: Model): number | undefined {
  const { max_context_window_tokens: window, max_prompt_tokens: prompt } =
    model.capabilities.limits
  if (window !== undefined && prompt !== undefined) {
    return Math.min(window, prompt)
  }
  return window ?? prompt ?? learnedWindows.get(model.id)
}

export type ContextChoice =
  | { status: "ok"; model: Model }
  /** Every candidate's window is known and none is large enough. */
  | { status: "too-small"; largest: number }
  /** No candidate known to fit; these ids have no known window. */
  | { status: "unknown"; unknownIds: Array<string> }

function escapeRegExp(text: string): string {
  return text.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`)
}

function isChat(model: Model): boolean {
  const type = (model as { capabilities?: { type?: string } }).capabilities
    ?.type
  return !type || type === "chat"
}

/**
 * The chat models that run `from` with another context window: Copilot's
 * long-context variant ids (`<from>-1m`, `<from>-1m-internal`), the
 * `-internal` one first as variant picking prefers it, and only those that
 * serve `endpoint` when one is given.
 */
function contextVariants(
  from: Model,
  models: ReadonlyArray<Model>,
  endpoint: string | null,
): Array<Model> {
  const variant = new RegExp(
    `^${escapeRegExp(from.id)}-\\d+[km](?:-internal)?$`,
    "i",
  )
  return models
    .filter(
      (candidate) =>
        variant.test(candidate.id)
        && isChat(candidate)
        && (!endpoint || candidate.supported_endpoints?.includes(endpoint)),
    )
    .sort(
      (a, b) =>
        Number(b.id.endsWith("-internal")) - Number(a.id.endsWith("-internal")),
    )
}

/** `from` and its long-context variants, `from` first. */
function contextCandidates(
  from: Model,
  models: ReadonlyArray<Model>,
  endpoint: string | null,
): Array<Model> {
  return [from, ...contextVariants(from, models, endpoint)]
}

/**
 * The model that serves `from` with a context window of at least `wanted`
 * tokens: `from` itself when it is large enough, otherwise the smallest
 * long-context variant that is (on a tie, the first: `from`, then
 * `-internal`). Only variants that serve `endpoint` are considered.
 */
export function chooseContextModel(
  from: Model,
  wanted: number,
  {
    models,
    endpoint = null,
  }: { models: ReadonlyArray<Model>; endpoint?: string | null },
): ContextChoice {
  let best: { model: Model; window: number } | undefined
  let largest = 0
  const unknownIds: Array<string> = []
  for (const model of contextCandidates(from, models, endpoint)) {
    const window = contextWindowOf(model)
    if (window === undefined) {
      unknownIds.push(model.id)
      continue
    }
    largest = Math.max(largest, window)
    if (window >= wanted && (!best || window < best.window)) {
      best = { model, window }
    }
  }
  if (best) return { status: "ok", model: best.model }
  if (unknownIds.length > 0) return { status: "unknown", unknownIds }
  return { status: "too-small", largest }
}

/**
 * The ids worth asking a provider about before choosing: `from` when its
 * window is unknown (it is preferred whenever it fits, even if a variant is
 * known to), and every unknown candidate when nothing known fits.
 */
export function contextLookupIds(
  from: Model,
  wanted: number,
  models: ReadonlyArray<Model>,
): Array<string> {
  const choice = chooseContextModel(from, wanted, { models })
  if (choice.status === "unknown") return choice.unknownIds
  return contextWindowOf(from) === undefined ? [from.id] : []
}

export interface ContextLookup {
  /** Fetch Copilot's model list again into `state.models`. */
  refreshCatalog: () => Promise<void>
  /** A Claude model's context window from Anthropic's Models API, or
   *  undefined when it can't be asked or doesn't say. */
  anthropicWindow: (copilotId: string) => Promise<number | undefined>
  now: () => number
}

/** Copilot's list is fetched again at most this often for this purpose. */
const CATALOG_REFRESH_MS = 60_000
/** A provider that didn't answer for an id isn't asked again for this long. */
const MISS_RETRY_MS = 10 * 60_000

interface AnthropicModelInfo {
  max_input_tokens?: unknown
}

/** Asks only with the key configured in Maximal, never ANTHROPIC_API_KEY
 *  from the environment: without one, nothing is sent. */
async function anthropicWindow(copilotId: string): Promise<number | undefined> {
  const key = getConfiguredAnthropicApiKey()
  if (!copilotId.startsWith("claude-") || !key) return undefined
  // Copilot uses dotted versions (claude-opus-5.5); Anthropic uses dashes.
  const id = copilotId.replaceAll(".", "-")
  try {
    const response = await sendRequest(
      `https://api.anthropic.com/v1/models/${encodeURIComponent(id)}`,
      {
        headers: { "anthropic-version": ANTHROPIC_API_VERSION },
        anthropicApiKey: key,
        timeoutMs: GITHUB_API_TIMEOUT_MS,
      },
    )
    if (!response.ok) return undefined
    const info = (await response.json()) as AnthropicModelInfo
    const tokens = info.max_input_tokens
    return typeof tokens === "number" && tokens > 0 ? tokens : undefined
  } catch (error) {
    consola.debug(`Anthropic model lookup for ${id} failed:`, error)
    return undefined
  }
}

const defaultLookup: ContextLookup = {
  refreshCatalog: cacheModels,
  anthropicWindow,
  now: Date.now,
}

let lookup: ContextLookup = defaultLookup
let lastRefreshAt: number | undefined
let refreshing: Promise<void> | undefined
const missedAt = new Map<string, number>()

async function refreshCatalogOnce(): Promise<void> {
  if (refreshing) return refreshing
  const at = lookup.now()
  if (lastRefreshAt !== undefined && at - lastRefreshAt < CATALOG_REFRESH_MS) {
    return
  }
  lastRefreshAt = at
  refreshing = lookup
    .refreshCatalog()
    .catch((error: unknown) => {
      consola.warn("Couldn't refresh Copilot's model list:", error)
    })
    .finally(() => {
      refreshing = undefined
    })
  return refreshing
}

const asking = new Map<string, Promise<void>>()

async function askProvidersNow(id: string): Promise<void> {
  const at = lookup.now()
  const window = await lookup.anthropicWindow(id)
  if (window === undefined) {
    missedAt.set(id, at)
    return
  }
  missedAt.delete(id)
  learnedWindows.set(id, window)
  learnedVersion += 1
}

/** Ask once for `id`, however many requests want it at the same time. */
async function askProviders(id: string): Promise<void> {
  const pending = asking.get(id)
  if (pending) return pending
  const missed = missedAt.get(id)
  if (missed !== undefined && lookup.now() - missed < MISS_RETRY_MS) return
  const ask = askProvidersNow(id).finally(() => asking.delete(id))
  asking.set(id, ask)
  return ask
}

/**
 * Finds context windows the catalog doesn't state. `unknownIds` re-reads the
 * current catalog and returns the ids still unknown (none when the request no
 * longer needs a lookup). Copilot's list is fetched again first; ids it
 * still leaves blank are asked of their vendor's API.
 */
export async function lookUpContextWindows(
  unknownIds: () => ReadonlyArray<string>,
): Promise<void> {
  if (unknownIds().length === 0) return
  await refreshCatalogOnce()
  await Promise.all(unknownIds().map((id) => askProviders(id)))
}

/** Test seam: swap the provider lookups and forget everything learned;
 *  `undefined` restores the defaults. */
export function __setContextLookupForTests(
  replacement: Partial<ContextLookup> | undefined,
): void {
  lookup = replacement ? { ...defaultLookup, ...replacement } : defaultLookup
  learnedWindows.clear()
  learnedVersion += 1
  missedAt.clear()
  asking.clear()
  lastRefreshAt = undefined
  refreshing = undefined
}
