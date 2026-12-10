/**
 * Whether Maximal can reach GitHub to mint its Copilot token, and the one
 * notice that says it can't.
 *
 * Every mint and refresh goes through token.ts, which reports here: a failure
 * that isn't a rejection (offline, a timeout, GitHub 5xx) counts, and any
 * success clears the count. The retries are the refresh loop's (token.ts) and
 * the registry adoption watcher's (registry-adoption.ts), both every 15 s. A
 * short blip, such as waking from sleep before the network is back, stays
 * quiet; `NOTICE_AFTER_FAILURES` in a row is an outage, told once
 * (`copilot-unreachable`) until a mint works again.
 *
 * While the count is up, a completion's 401 says nothing about the sign-in:
 * the Copilot token it carried may have expired because it couldn't be
 * refreshed. The completion path (proxy-errors.ts) leaves the verdict to the
 * next refresh, which asks GitHub directly, instead of flagging the account
 * for a new sign-in.
 *
 * One outage, one notice: a proxy or a GitHub-wide outage can fail both the
 * refresh and completions with 5xx. Once refreshes count as an outage, a
 * completion's server error isn't told (upstream-request.ts asks
 * `isCopilotOutage`); and the outage isn't told while the last completion
 * ended in a server error, which was told already (`copilot-server-error`).
 */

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

/** A mint or refresh worked: the outage, if any, is over. */
export function noteCopilotReachable(): void {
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

/** Tests only. */
export function __resetCopilotReachabilityForTests(): void {
  failures = 0
}
