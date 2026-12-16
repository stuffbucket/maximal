/**
 * Environment variables the FigJam packages read, each under its `MAXIMAL_`
 * name with the old name as a deprecated fallback. The bridge, its CLI, the
 * layout tools and the plugin all read through `envVar`, so the fallback rule
 * lives here once.
 *
 * Warnings go to stderr only: agents parse the `figjam` CLI's stdout. They name
 * variables, never values (one of them is a token).
 */

const warned = new Set<string>()

function warnOnce(legacy: string, message: string): void {
  if (warned.has(legacy)) return
  warned.add(legacy)
  console.warn(message)
}

// Not a type guard: a blank value is still a string, and is returned as one.
const isSet = (value: string | undefined): boolean =>
  (value?.trim() ?? "") !== ""

/**
 * `name`'s value, or `legacy`'s when `name` is unset or blank. Reading
 * `legacy`, or finding both set to different values, warns once per process.
 * When neither is set this returns whichever exists (blank) or undefined, so a
 * caller that refuses a blank value still does.
 */
export function envVar(
  name: string,
  legacy: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const current = env[name]
  const old = env[legacy]
  if (isSet(current)) {
    if (isSet(old) && old !== current)
      warnOnce(
        legacy,
        `Both ${name} and ${legacy} are set; using ${name}. ${legacy} is deprecated: unset it.`,
      )
    return current
  }
  if (isSet(old)) {
    warnOnce(legacy, `${legacy} is deprecated; set ${name} instead.`)
    return old
  }
  return current ?? old
}
