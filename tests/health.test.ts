import { describe, expect, test } from "bun:test"

import type { StatusResponse } from "~/lib/runtime-state/status"

import {
  buildHealth,
  healthHttpStatus,
  readiness,
} from "~/lib/runtime-state/health"

const NOW = new Date("2026-12-09T12:00:00.000Z")

function status(
  overrides: {
    authenticated?: boolean
    ready?: boolean
    cached?: number
    failed?: number
  } = {},
): StatusResponse {
  const {
    authenticated = true,
    ready = true,
    cached = 30,
    failed = 0,
  } = overrides
  return {
    service: "maximal",
    status: "ok",
    version: "1.2.3",
    uptime_ms: 61_500,
    subsystems: {
      copilot: { authenticated, ready, account_type: "individual" },
      models: { cached },
      plugins: { active: 3, failed },
      update: { latest: null, update_available: false, update_command: null },
    },
  }
}

describe("readiness", () => {
  test("ready once Copilot can serve", () => {
    expect(readiness(status())).toEqual({ ready: true })
  })

  test("explains a missing sign-in", () => {
    expect(readiness(status({ authenticated: false, ready: false }))).toEqual({
      ready: false,
      reason: "not signed in to GitHub",
    })
  })

  test("explains a signed-in account without a Copilot token", () => {
    expect(readiness(status({ ready: false }))).toEqual({
      ready: false,
      reason: "Copilot token not available",
    })
  })
})

describe("buildHealth", () => {
  test("all good is pass with the draft's fields", () => {
    const health = buildHealth(status(), NOW)
    expect(health.status).toBe("pass")
    expect(health.serviceId).toBe("maximal")
    expect(health.releaseId).toBe("1.2.3")
    expect(health.output).toBeUndefined()
    expect(Object.keys(health.checks).sort()).toEqual([
      "copilot:authenticated",
      "copilot:ready",
      "models:cached",
      "plugins:failed",
      "uptime",
    ])
    for (const [check] of Object.values(health.checks)) {
      expect(check.status).toBe("pass")
      expect(check.time).toBe(NOW.toISOString())
    }
    expect(health.checks.uptime[0]).toMatchObject({
      componentType: "system",
      observedValue: 61,
      observedUnit: "s",
    })
  })

  test("a failed plugin or an empty catalog is warn, still 200", () => {
    const plugin = buildHealth(status({ failed: 2 }), NOW)
    expect(plugin.status).toBe("warn")
    expect(plugin.checks["plugins:failed"][0]).toMatchObject({
      observedValue: 2,
      status: "warn",
      output: "2 plugin(s) failed to start",
    })
    expect(healthHttpStatus(plugin.status)).toBe(200)

    const models = buildHealth(status({ cached: 0 }), NOW)
    expect(models.status).toBe("warn")
    expect(models.checks["models:cached"][0].status).toBe("warn")
  })

  test("not ready is fail, 503, and outranks warnings", () => {
    const health = buildHealth(
      status({ authenticated: false, ready: false, failed: 1 }),
      NOW,
    )
    expect(health.status).toBe("fail")
    expect(health.output).toBe("not signed in to GitHub")
    expect(health.checks["copilot:authenticated"][0].status).toBe("fail")
    expect(health.checks["copilot:ready"][0]).toMatchObject({
      observedValue: false,
      status: "fail",
      output: "not signed in to GitHub",
    })
    expect(healthHttpStatus(health.status)).toBe(503)
  })

  test("exposes no tokens or account details", () => {
    const text = JSON.stringify(buildHealth(status(), NOW))
    expect(text).not.toContain("individual")
    expect(text).not.toMatch(/token["']?\s*:/i)
  })
})
