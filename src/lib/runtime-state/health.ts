/**
 * Standard health endpoints, derived from the same in-memory snapshot as
 * `/status` (see `status.ts`). `/status` keeps its own shape for the Claude
 * Code shim; these follow the conventions generic tooling expects:
 *
 *   - `/healthz`: liveness. `200 ok` whenever the process answers.
 *   - `/readyz`:  readiness. `200 ok` once Copilot can serve completions,
 *                 otherwise `503 not ready: <reason>`.
 *   - `/health`:  the IETF draft "Health Check Response Format for HTTP
 *                 APIs" (`application/health+json`), with `pass`, `warn` or
 *                 `fail` and a `checks` map. `fail` answers 503.
 *
 * Like `/status`, everything here is safe unauthenticated: booleans and
 * counts, no tokens, logins or PII.
 */

import type { StatusResponse } from "./status"

export const HEALTH_CONTENT_TYPE = "application/health+json"

export type HealthStatus = "pass" | "warn" | "fail"

/** One entry of a `checks` array (the draft's check object). */
export interface HealthCheck {
  componentType: string
  observedValue: boolean | number
  observedUnit?: string
  status: HealthStatus
  time: string
  output?: string
}

export interface HealthResponse {
  status: HealthStatus
  serviceId: "maximal"
  releaseId: string
  description: string
  output?: string
  checks: Record<string, Array<HealthCheck>>
}

export interface Readiness {
  ready: boolean
  /** Why it isn't ready; undefined when ready. */
  reason?: string
}

/** Ready means the proxy can serve completions right now. */
export function readiness(status: StatusResponse): Readiness {
  const { copilot } = status.subsystems
  if (copilot.ready) return { ready: true }
  return {
    ready: false,
    reason:
      copilot.authenticated ?
        "Copilot token not available"
      : "not signed in to GitHub",
  }
}

const RANK: Record<HealthStatus, number> = { pass: 0, warn: 1, fail: 2 }

/** Build the `/health` body. `now` is injectable for tests. */
export function buildHealth(
  status: StatusResponse,
  now: Date = new Date(),
): HealthResponse {
  const time = now.toISOString()
  const { copilot, models, plugins } = status.subsystems
  const ready = readiness(status)

  const checks: Record<string, Array<HealthCheck>> = {
    "copilot:authenticated": [
      {
        componentType: "component",
        observedValue: copilot.authenticated,
        status: copilot.authenticated ? "pass" : "fail",
        time,
        ...(copilot.authenticated ? {} : { output: "not signed in to GitHub" }),
      },
    ],
    "copilot:ready": [
      {
        componentType: "component",
        observedValue: copilot.ready,
        status: ready.ready ? "pass" : "fail",
        time,
        ...(ready.reason ? { output: ready.reason } : {}),
      },
    ],
    "models:cached": [
      {
        componentType: "component",
        observedValue: models.cached,
        observedUnit: "models",
        status: models.cached > 0 ? "pass" : "warn",
        time,
        ...(models.cached > 0 ? {} : { output: "model catalog not loaded" }),
      },
    ],
    "plugins:failed": [
      {
        componentType: "component",
        observedValue: plugins.failed,
        observedUnit: "plugins",
        status: plugins.failed > 0 ? "warn" : "pass",
        time,
        ...(plugins.failed > 0 ?
          { output: `${plugins.failed} plugin(s) failed to start` }
        : {}),
      },
    ],
    uptime: [
      {
        componentType: "system",
        observedValue: Math.floor(status.uptime_ms / 1000),
        observedUnit: "s",
        status: "pass",
        time,
      },
    ],
  }

  const overall = Object.values(checks)
    .flat()
    .reduce<HealthStatus>(
      (worst, check) =>
        RANK[check.status] > RANK[worst] ? check.status : worst,
      "pass",
    )

  return {
    status: overall,
    serviceId: "maximal",
    releaseId: status.version,
    description: "Maximal proxy",
    ...(overall === "fail" && ready.reason ? { output: ready.reason } : {}),
    checks,
  }
}

/** The draft's mapping: pass and warn are 2xx, fail is 5xx. */
export function healthHttpStatus(status: HealthStatus): 200 | 503 {
  return status === "fail" ? 503 : 200
}
