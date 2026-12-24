/**
 * Converge a signed-out or degraded sidecar onto the registry's active account.
 *
 * `maximal auth` runs in another process and writes its sign-in to
 * accounts.json. Without this watcher a running sidecar never sees it and keeps
 * serving unauthenticated until restarted. A signed-in session is never
 * touched: switching a working identity stays the user's call.
 *
 * Each token is tried once, except one that couldn't reach Copilot (offline,
 * GitHub 5xx): that is the active account waiting for the network, so it is
 * tried again every `RETRY_UNREACHABLE_MS` until a mint works or is rejected.
 * Boot and a device-code sign-in hand theirs over the same way
 * (`markCopilotUnreachable`).
 */

import type {
  AccountRecord,
  AccountRegistry,
} from "~/lib/auth/github-token-store"

import {
  type AuthStateKind,
  copilotAccess,
  getAuthStateKind,
  markAuthDegraded,
  markCopilotUnreachable,
  markSignedOut,
} from "~/lib/auth/auth-controller"
import { switchActiveAccountLive } from "~/lib/auth/auth-recovery"
import {
  getActiveRecord,
  readDefaultRegistry,
} from "~/lib/auth/github-token-store"
import { CopilotAuthFatalError } from "~/lib/errors/http-errors"
import { createTeeLogger } from "~/lib/platform/logger"
import { clearTokenTrio } from "~/lib/runtime-state/state"

const log = createTeeLogger("auth")

type ActiveAccount = AccountRecord & { key: string }

const isAdoptable = (kind: AuthStateKind) =>
  kind === "signed-out" || kind === "error"

function activeAccount(reg: AccountRegistry): ActiveAccount | null {
  const rec = getActiveRecord(reg)
  return rec && reg.activeKey ? { ...rec, key: reg.activeKey } : null
}

/** How long an account that couldn't reach Copilot waits before the next
 *  try: the refresh loop's retry cadence (token.ts). */
export const RETRY_UNREACHABLE_MS = 15_000

export function pickAdoption(input: {
  authKind: AuthStateKind
  active: ActiveAccount | null
  lastAttemptedToken: string | null
  /** When the last attempted token may be tried again; null: never. */
  retryAtMs?: number | null
  nowMs?: number
}): ActiveAccount | null {
  const { authKind, active, lastAttemptedToken } = input
  if (!isAdoptable(authKind) || !active || active.needsReauth) return null
  if (active.token !== lastAttemptedToken) return active
  const retryAtMs = input.retryAtMs ?? null
  return retryAtMs !== null && (input.nowMs ?? Date.now()) >= retryAtMs ?
      active
    : null
}

let lastAttemptedToken: string | null = null
let retryAtMs: number | null = null
let inFlight: Promise<void> | null = null
let timer: ReturnType<typeof setInterval> | null = null

async function adopt(rec: ActiveAccount): Promise<void> {
  try {
    await switchActiveAccountLive(rec)
    log.info(`Signed in ${rec.login} from accounts.json.`)
  } catch (error) {
    if (error instanceof CopilotAuthFatalError) {
      await markAuthDegraded(error)
      return
    }
    log.warn(
      `Couldn't reach Copilot for ${rec.login}; trying again in ${RETRY_UNREACHABLE_MS / 1000}s:`,
      error,
    )
    clearTokenTrio()
    // Unless a sign-in started meanwhile: that owns the state now.
    if (isAdoptable(getAuthStateKind())) markCopilotUnreachable()
    retryAtMs = Date.now() + RETRY_UNREACHABLE_MS
  }
}

// `readDefaultRegistry` reads a file it can't read or parse as empty, so one
// read without an active account could be a torn write rather than a sign-out.
// A `needsReauth` flag is an explicit write and counts at once.
let readsWithoutAccount = 0
const READS_TO_CONFIRM_SIGN_OUT = 2

/** While reconnecting, clients are held and told to retry. That's wrong once
 *  the account they're waiting for was signed out, or flagged, elsewhere
 *  (`maximal auth`): nothing will reconnect, so they should be told to sign in. */
function reconnectEnded(active: ActiveAccount | null): boolean {
  if (copilotAccess() !== "unreachable") {
    readsWithoutAccount = 0
    return false
  }
  if (active?.needsReauth) return true
  readsWithoutAccount = active ? 0 : readsWithoutAccount + 1
  return readsWithoutAccount >= READS_TO_CONFIRM_SIGN_OUT
}

async function adoptFromRegistry(): Promise<void> {
  const active = activeAccount(await readDefaultRegistry())
  if (reconnectEnded(active)) {
    markSignedOut()
    return
  }
  const rec = pickAdoption({
    authKind: getAuthStateKind(),
    active,
    lastAttemptedToken,
    retryAtMs,
  })
  if (!rec) return
  // Recorded before the attempt so a failing token isn't tried every tick.
  lastAttemptedToken = rec.token
  retryAtMs = null
  await adopt(rec)
}

export function tickRegistryAdoption(): Promise<void> {
  if (!inFlight && isAdoptable(getAuthStateKind())) {
    inFlight = adoptFromRegistry().finally(() => {
      inFlight = null
    })
  }
  return inFlight ?? Promise.resolve()
}

export function stopRegistryAdoption(): void {
  if (timer) clearInterval(timer)
  timer = null
}

/** Seeds the boot-time active token as already attempted, then polls.
 *  `retryActive`: boot couldn't reach Copilot with it, so retry it. */
export async function startRegistryAdoption(opts?: {
  intervalMs?: number
  retryActive?: boolean
}): Promise<() => void> {
  stopRegistryAdoption()
  readsWithoutAccount = 0
  lastAttemptedToken = activeAccount(await readDefaultRegistry())?.token ?? null
  retryAtMs = opts?.retryActive ? Date.now() + RETRY_UNREACHABLE_MS : null
  timer = setInterval(() => {
    tickRegistryAdoption().catch((error: unknown) => {
      log.warn("Registry adoption tick failed:", error)
    })
  }, opts?.intervalMs ?? 3000)
  timer.unref()
  return stopRegistryAdoption
}
