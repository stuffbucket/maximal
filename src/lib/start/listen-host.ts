/**
 * The interface the proxy binds. Loopback unless `MAXIMAL_HOST` says
 * otherwise: the proxy answers every caller that can reach it, so listening on
 * all interfaces has to be a choice (`MAXIMAL_HOST=0.0.0.0`, or `::` for
 * IPv6), never the default. The proxy always passes this to srvx, which would
 * otherwise read `HOST` and fall back to Bun's `0.0.0.0`.
 *
 * `HOST` is not read: dev servers and shells export it for their own use, and
 * an inherited one must not expose the proxy. A `HOST` that would have changed
 * the address gets one warning per process naming the `MAXIMAL_HOST` to set.
 */
export const DEFAULT_LISTEN_HOST = "127.0.0.1"

let warnedIgnoredHost = false

function warnOnce(message: string): void {
  if (warnedIgnoredHost) return
  warnedIgnoredHost = true
  console.warn(message)
}

export function listenHostname(
  env: Record<string, string | undefined> = process.env,
  warn: (message: string) => void = warnOnce,
): string {
  const host = env.MAXIMAL_HOST?.trim()
  if (host) return host
  const ignored = env.HOST?.trim()
  if (ignored && ignored !== DEFAULT_LISTEN_HOST) {
    warn(
      `maximal: HOST=${ignored} is no longer read; listening on`
        + ` ${DEFAULT_LISTEN_HOST}. To listen on ${ignored}, set`
        + ` MAXIMAL_HOST=${ignored} instead.`,
    )
  }
  return DEFAULT_LISTEN_HOST
}
