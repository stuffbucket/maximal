/**
 * Whether Maximal can reach GitHub to mint its Copilot token, the one notice
 * that says it can't, and the requests held while it can't (below).
 *
 * Every mint and refresh goes through token.ts, which reports here: a failure
 * that isn't a rejection (offline, a timeout, GitHub 5xx) counts, and any
 * success clears the count. The retries are the refresh loop's (token.ts) and
 * the registry adoption watcher's (registry-adoption.ts), both every 15 s. A
 * short blip, such as waking from sleep before the network is back, stays
 * quiet; `NOTICE_AFTER_FAILURES` in a row is an outage, told once
 * (`copilot-unreachable`) until a mint works again.
 *
 * A completion's 401 first mints a new Copilot token (`renewCopilotToken`);
 * a mint that can't reach GitHub counts here like a failed refresh. Only the
 * token endpoint can reject the sign-in, so nothing a completion answers
 * flags the account.
 *
 * One outage, one notice: a proxy or a GitHub-wide outage can fail both the
 * refresh and completions with 5xx. Once refreshes count as an outage, a
 * completion's server error isn't told (upstream-request.ts asks
 * `isCopilotOutage`); and the outage isn't told while the last completion
 * ended in a server error, which was told already (`copilot-server-error`).
 */

import { requestContext } from "~/lib/http/request-context"
import { notifyUser, resolveNotice } from "~/lib/notify/notify-user"
import { state } from "~/lib/runtime-state/state"

/** Consecutive failures (about a minute of retries) that make an outage. */
export const NOTICE_AFTER_FAILURES = 4

let failures = 0

/** A mint or refresh failed for a reason other than a rejection. */
export function noteCopilotUnreachable(): void {
  failures++
  const toldAsServerError = (state.lastUpstreamRejection?.status ?? 0) >= 500
  if (isCopilotOutage() && !toldAsServerError) {
    notifyCopilotUnreachable()
  }
}

/** A mint or refresh worked: the outage, if any, is over, and held requests
 *  go ahead. */
export function noteCopilotReachable(): void {
  circuitOpen = false
  wakeHeldRequests()
  if (failures === 0) return
  failures = 0
  resolveNotice("copilot-unreachable", {})
}

/** Enough mints or refreshes in a row failed to count as an outage, which
 *  has one notice. */
export function isCopilotOutage(): boolean {
  return failures >= NOTICE_AFTER_FAILURES
}

/** The last mint or refresh failed without a rejection. */
export function isCopilotUnreachable(): boolean {
  return failures > 0
}

/** Tell the person now, once per outage: for a sign-in they're waiting on. */
export function notifyCopilotUnreachable(): void {
  notifyUser({
    code: "copilot-unreachable",
    params: {},
    message:
      "Maximal can't connect to GitHub Copilot. Requests fail until it does; check your internet connection. Maximal keeps trying.",
    cooldownMs: Infinity,
  })
}

// ── Held requests ────────────────────────────────────────────────────────────
// Maximal owns the retrying: while it can't reach Copilot, a request waits
// (before any byte of the response is sent) for the background retries to get
// through, instead of failing and making the client retry on top of them.

/** The longest a request waits for Copilot: under the 45 s after which Claude
 *  Code shows "Waiting for API response · check your network". */
export const COPILOT_HOLD_MS = 35_000

/** Requests that may wait at once; more are answered at once. */
export const MAX_HELD_REQUESTS = 64

let holdMs = COPILOT_HOLD_MS
let held = 0
/** A held request ran out of time: until Copilot answers again, answer at
 *  once instead of holding, so only the first request of an outage waits. */
let circuitOpen = false
let change = Promise.withResolvers<undefined>()

/** Something that decides whether a request can reach Copilot changed (a
 *  mint or refresh worked, the sign-in changed, Copilot answered): every held
 *  request looks again. One shared wait, however many are held. */
export function wakeHeldRequests(): void {
  const current = change
  change = Promise.withResolvers<undefined>()
  current.resolve()
}

/** Copilot answered a request: it can be reached. */
export function noteCopilotServed(): void {
  if (!circuitOpen) return
  circuitOpen = false
  wakeHeldRequests()
}

/** When the current request must stop waiting: `COPILOT_HOLD_MS` after its
 *  first hold, so waiting at the gate and again after sending share one
 *  window. */
export function copilotHoldDeadline(): number {
  const store = requestContext.getStore()
  if (!store) return Date.now() + holdMs
  store.copilotHoldDeadlineMs ??= Date.now() + holdMs
  return store.copilotHoldDeadlineMs
}

/**
 * Hold a request that can't reach Copilot until `ready()` is true after a
 * change (above), or until `deadlineMs` (`copilotHoldDeadline()`, one window
 * per request however often it holds). True when ready; false at once while
 * the circuit is open or `MAX_HELD_REQUESTS` are held, and when the window runs
 * out, which opens the circuit. A client that leaves ends its hold: this
 * rejects with `signal`'s reason.
 */
export async function holdForCopilot(
  ready: () => boolean,
  { signal, deadlineMs }: { signal?: AbortSignal; deadlineMs: number },
): Promise<boolean> {
  if (circuitOpen || held >= MAX_HELD_REQUESTS) return false
  signal?.throwIfAborted()
  held++
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), deadlineMs - Date.now())
    })
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () =>
        reject(new DOMException("The client went away.", "AbortError"))
      signal?.addEventListener("abort", onAbort, { once: true })
    })
    for (;;) {
      const woke = await Promise.race([
        change.promise.then(() => "change" as const),
        timedOut,
        aborted,
      ])
      if (woke === "timeout") {
        // eslint-disable-next-line require-atomic-updates -- opening it is right whatever it was: this request waited the whole window.
        circuitOpen = true
        return false
      }
      if (ready()) return true
    }
  } finally {
    held--
    clearTimeout(timer)
    if (onAbort) signal?.removeEventListener("abort", onAbort)
  }
}

/** Tests only. */
export function __resetCopilotReachabilityForTests(
  opts: { holdMs?: number } = {},
): void {
  failures = 0
  circuitOpen = false
  holdMs = opts.holdMs ?? COPILOT_HOLD_MS
}
