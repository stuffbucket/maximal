/**
 * Maximal's own environment variables, each with the deprecated name it
 * replaced. The new name wins; the old one is read only when the new one is
 * unset or blank, with one warning per process naming the replacement.
 *
 * A dependency-free leaf: `src/main.ts` calls {@link adoptMaximalEnv} before
 * it loads anything else, and every read site calls {@link readMaximalEnv}.
 */
export const DEPRECATED_ENV_NAMES = {
  MAXIMAL_CONFIG_DIR: "COPILOT_API_HOME",
  MAXIMAL_GITHUB_ENTERPRISE_URL: "COPILOT_API_ENTERPRISE_URL",
  MAXIMAL_GITHUB_OAUTH_APP: "COPILOT_API_OAUTH_APP",
} as const

export type MaximalEnvName = keyof typeof DEPRECATED_ENV_NAMES

type Env = Record<string, string | undefined>
type Warn = (message: string) => void

const warned = new Set<string>()

function warnOncePerProcess(message: string): void {
  if (warned.has(message)) return
  warned.add(message)
  console.warn(message)
}

/**
 * The trimmed value of `name`, else of its deprecated name, else `undefined`.
 * Blank values count as unset.
 */
export function readMaximalEnv(
  name: MaximalEnvName,
  env: Env = process.env,
  warn: Warn = warnOncePerProcess,
): string | undefined {
  const oldName = DEPRECATED_ENV_NAMES[name]
  const value = env[name]?.trim() || undefined
  const oldValue = env[oldName]?.trim() || undefined
  if (value === undefined) {
    if (oldValue !== undefined) {
      warn(`maximal: ${oldName} is deprecated; set ${name} instead.`)
    }
    return oldValue
  }
  if (oldValue !== undefined && oldValue !== value) {
    warn(
      `maximal: ${name} and ${oldName} are both set and differ; using ${name}.`
        + ` ${oldName} is deprecated; unset it.`,
    )
  }
  return value
}

/**
 * Rewrite `env` to the new names only: each resolved value moves to its new
 * name and the deprecated name is removed, so the processes Maximal starts
 * inherit the new names and don't warn again.
 */
export function adoptMaximalEnv(
  env: Env = process.env,
  warn: Warn = warnOncePerProcess,
): void {
  for (const name of Object.keys(
    DEPRECATED_ENV_NAMES,
  ) as Array<MaximalEnvName>) {
    const value = readMaximalEnv(name, env, warn)
    Reflect.deleteProperty(env, DEPRECATED_ENV_NAMES[name])
    if (value !== undefined) env[name] = value
  }
}
