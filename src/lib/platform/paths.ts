import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import { readMaximalEnv } from "~/lib/platform/maximal-env"

const AUTH_APP = readMaximalEnv("MAXIMAL_GITHUB_OAUTH_APP") ?? ""
const ENTERPRISE_PREFIX =
  readMaximalEnv("MAXIMAL_GITHUB_ENTERPRISE_URL") ? "ent_" : ""

/** Inputs to {@link resolveAppDir}, injected so the resolver is pure/testable. */
export interface AppDirEnv {
  platform: NodeJS.Platform
  homedir: string
  /** `MAXIMAL_CONFIG_DIR` override (highest precedence on every platform). */
  configDir?: string
  /** `%APPDATA%` (win32 only); falls back to `<home>\AppData\Roaming`. */
  appData?: string
}

/**
 * Resolve the single app-data root, per the cross-platform convention:
 *   - `MAXIMAL_CONFIG_DIR` overrides everywhere (highest precedence).
 *   - win32:  `%APPDATA%\maximal`  (fallback `<home>\AppData\Roaming\maximal`).
 *   - else:   `<home>/.local/share/maximal`  (macOS + Linux, unchanged).
 *
 * Logs live at `<root>/logs` on every platform — the caller derives that from
 * this single root, so there is exactly one place the convention is encoded.
 */
export function resolveAppDir(env: AppDirEnv): string {
  const override = env.configDir?.trim()
  if (override) {
    return override
  }
  if (env.platform === "win32") {
    const roaming =
      env.appData?.trim() || path.join(env.homedir, "AppData", "Roaming")
    return path.join(roaming, "maximal")
  }
  return path.join(env.homedir, ".local", "share", "maximal")
}

const APP_DIR = resolveAppDir({
  platform: process.platform,
  homedir: os.homedir(),
  configDir: readMaximalEnv("MAXIMAL_CONFIG_DIR"),
  appData: process.env.APPDATA,
})

const GITHUB_TOKEN_PATH = path.join(
  APP_DIR,
  AUTH_APP,
  ENTERPRISE_PREFIX + "github_token",
)
// Multi-account registry (schema v2). Co-located with the legacy single-record
// token file so it inherits the same oauth-app + enterprise-prefix namespacing.
const ACCOUNTS_PATH = path.join(
  APP_DIR,
  AUTH_APP,
  ENTERPRISE_PREFIX + "accounts.json",
)
const CONFIG_PATH = path.join(APP_DIR, "config.json")

export const PATHS = {
  APP_DIR,
  GITHUB_TOKEN_PATH,
  ACCOUNTS_PATH,
  CONFIG_PATH,
}

export async function ensurePaths(): Promise<void> {
  await fs.mkdir(path.join(PATHS.APP_DIR, AUTH_APP), { recursive: true })
  await ensureFile(PATHS.GITHUB_TOKEN_PATH)
  await ensureFile(PATHS.CONFIG_PATH)
}

async function ensureFile(filePath: string): Promise<void> {
  try {
    await fs.access(filePath, fs.constants.W_OK)
  } catch {
    await fs.writeFile(filePath, "")
    await fs.chmod(filePath, 0o600)
  }
}
