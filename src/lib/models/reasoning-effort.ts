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
