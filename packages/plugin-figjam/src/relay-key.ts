/**
 * The FigJam relay key's lifetime: one Maximal profile.
 *
 * The key is stamped into the Figma plugin's panel when the plugin folder is
 * written, and the panel offers it to Maximal's relay on every (re)connect. A
 * key that changed whenever Maximal restarted would leave an open panel
 * retrying with a key nobody accepts until the user ran the plugin again. So
 * the key is kept at `<data dir>/figjam/relay-key` (owner-only, beside the
 * bridge's `pairing-token`) and reused across restarts. Anyone who can read
 * that file can already read the plugin folder's `ui.html`, which holds the
 * same key. Delete the file and restart Maximal to rotate it.
 *
 * Plugin generations run in child processes that inherit the parent's
 * environment, and a generation is replaced whenever the plugin inventory or
 * any plugin's settings change. So the parent (`runServer`) loads the key once,
 * before any generation spawns, and every generation reads it from the
 * environment. A plugin started without that parent (tests, a host that
 * doesn't call `initializeFigjamRelayKey`) falls back to a key of its own.
 */
import { dataDir as defaultDataDir } from "@stuffbucket/maximal-figjam-bridge/data-dir"
import { createRelayKey } from "@stuffbucket/maximal-figjam-bridge/server"
import { randomBytes } from "node:crypto"
import {
  chmodSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"

/** Carries the owning Maximal process's relay key to plugin generations. */
export const FIGJAM_RELAY_KEY_ENV = "MAXIMAL_FIGJAM_RELAY_KEY"

/** A relay key: 32 random bytes as base64url. */
const RELAY_KEY = /^[\w-]{43}$/

/** Where a profile's relay key lives: `<data dir>/figjam/relay-key`. */
export function relayKeyPath(base: string = defaultDataDir()): string {
  return path.join(base, "figjam", "relay-key")
}

function readKey(file: string): string | undefined {
  try {
    const key = readFileSync(file, "utf8").trim()
    return RELAY_KEY.test(key) ? key : undefined
  } catch {
    return undefined
  }
}

/**
 * The profile's persisted relay key, created on first use. A missing or
 * malformed file is (re)written owner-only. Two processes starting at once
 * agree: the first to link its file in wins and the other reads it. Throws
 * when the file can be neither read nor written.
 */
export function loadRelayKey(base: string = defaultDataDir()): string {
  const file = relayKeyPath(base)
  const existing = readKey(file)
  if (existing) {
    try {
      chmodSync(file, 0o600)
    } catch {
      // Tightening is best effort; the key is still this profile's.
    }
    return existing
  }
  mkdirSync(path.dirname(file), { recursive: true })
  const key = createRelayKey()
  const temp = `${file}.${randomBytes(6).toString("hex")}.tmp`
  writeFileSync(temp, `${key}\n`, { mode: 0o600, flag: "wx" })
  try {
    try {
      // Fails if another process created the file meanwhile.
      linkSync(temp, file)
      return key
    } catch {
      const raced = readKey(file)
      if (raced) return raced
      // Present but malformed: replace it.
      renameSync(temp, file)
      return key
    }
  } finally {
    rmSync(temp, { force: true })
  }
}

/**
 * Set this process's relay key from the profile's persisted one, replacing
 * any inherited value: a value left in the environment by whatever started
 * Maximal is never trusted. The owning Maximal process calls this before it
 * spawns plugin generations. If the key file can't be read or written, this
 * process gets a key of its own (open panels then need the plugin run again
 * after a restart) and `onError` hears why.
 */
export function initializeFigjamRelayKey(
  env: Record<string, string | undefined> = process.env,
  {
    dataDir,
    onError,
  }: { dataDir?: string; onError?: (error: unknown) => void } = {},
): string {
  let key: string
  try {
    key = loadRelayKey(dataDir)
  } catch (error) {
    onError?.(error)
    key = createRelayKey()
  }
  env[FIGJAM_RELAY_KEY_ENV] = key
  return key
}

/**
 * The key a plugin generation uses: the owning process's (inherited through
 * the environment) when it is well formed, otherwise a new one.
 */
export function generationRelayKey(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const inherited = env[FIGJAM_RELAY_KEY_ENV]
  return inherited !== undefined && RELAY_KEY.test(inherited) ?
      inherited
    : createRelayKey()
}
