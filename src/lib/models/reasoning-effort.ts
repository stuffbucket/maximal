import type { Model } from "~/services/copilot/get-models"

import type { Modelfile, ModelfileEffort } from "./modelfiles"

/** Reasoning effort levels, lowest first. */
const EFFORT_SCALE: ReadonlyArray<string> = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

/** The effort levels Anthropic's `output_config.effort` takes. */
export const MESSAGES_EFFORTS = [
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const

/** The effort levels Responses' `reasoning.effort` takes. */
export const RESPONSES_EFFORTS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const

/** A configured effort as `output_config.effort`, which has no `none` or
 *  `minimal`: those become `low`. */
export function toMessagesEffort(
  effort: ModelfileEffort | "max",
): (typeof MESSAGES_EFFORTS)[number] {
  return effort === "none" || effort === "minimal" ? "low" : effort
}

function rank(level: string): number {
  return EFFORT_SCALE.indexOf(level)
}

/**
 * The level nearest to `wanted` that the model supports and the wire accepts
 * (`allowed`), the lower one on a tie. `wanted` as is when the model lists no
 * levels, or none of them is allowed.
 */
export function nearestSupportedEffort<T extends string>(
  wanted: T,
  supported: ReadonlyArray<string> | undefined,
  allowed: ReadonlyArray<T>,
): T {
  if (!supported) return wanted
  const target = rank(wanted)
  let nearest: T | undefined
  for (const level of allowed) {
    if (!supported.includes(level)) continue
    if (
      nearest === undefined
      || Math.abs(rank(level) - target) < Math.abs(rank(nearest) - target)
    ) {
      nearest = level
    }
  }
  return nearest ?? wanted
}

/** The Responses levels a Modelfile can name; `max` isn't one of them. */
const MODELFILE_LEVELS = RESPONSES_EFFORTS.filter(
  (level): level is ModelfileEffort => level !== "max",
)

/**
 * The effort a Modelfile sets for a Responses or chat completions request, as
 * the nearest level the model lists; undefined when it sets none. When the
 * model lists no levels, the Modelfile's level replaces an effort the client
 * sent, and none is added when the client sent none.
 */
export function modelfileResponsesEffort(
  modelfile: Modelfile | undefined,
  model: Model | undefined,
  clientEffort: string | null | undefined,
): ModelfileEffort | undefined {
  if (!modelfile?.reasoningEffort) return undefined
  const supported = model?.capabilities.supports.reasoning_effort
  if (!supported?.length) {
    return clientEffort ? modelfile.reasoningEffort : undefined
  }
  return nearestSupportedEffort(
    modelfile.reasoningEffort,
    supported,
    MODELFILE_LEVELS,
  )
}
