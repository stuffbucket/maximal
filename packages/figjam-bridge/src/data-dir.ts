/**
 * Where the FigJam bridge keeps its files. Kept free of SQLite so a client can
 * find the pairing token without loading the chat store.
 *
 * <data> is Maximal's app folder, resolved as the core's `resolveAppDir`
 * (src/lib/platform/paths.ts) does; packages can't import the core, so the rule
 * is repeated here: $MAXIMAL_CONFIG_DIR (or the deprecated $COPILOT_API_HOME),
 * else %APPDATA%\maximal on Windows, else ~/.local/share/maximal.
 */
import os from "node:os"
import path from "node:path"

import { envVar } from "./env"

export function dataDir(): string {
  const override = envVar("MAXIMAL_CONFIG_DIR", "COPILOT_API_HOME")?.trim()
  if (override) return override
  const home = os.homedir()
  if (process.platform === "win32") {
    const roaming =
      process.env.APPDATA?.trim() || path.join(home, "AppData", "Roaming")
    return path.join(roaming, "maximal")
  }
  return path.join(home, ".local", "share", "maximal")
}

// Bridge admin token for HTTP and the figjam CLI (panels never see it; they get
// their own token when the user approves their pairing request): 32 random
// bytes, base64url, at <data>/figjam/pairing-token, mode 0600.
export function pairingTokenPath(base: string = dataDir()): string {
  return path.join(base, "figjam", "pairing-token")
}
