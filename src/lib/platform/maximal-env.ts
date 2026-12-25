/** Environment variables more than one core module reads. */
type MaximalEnvName =
  | "MAXIMAL_CONFIG_DIR"
  | "MAXIMAL_GITHUB_ENTERPRISE_URL"
  | "MAXIMAL_GITHUB_OAUTH_APP"

/** The trimmed value of `name`; a blank value counts as unset. */
export function readMaximalEnv(
  name: MaximalEnvName,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return env[name]?.trim() || undefined
}
