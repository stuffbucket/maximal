import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import {
  applyConfigLibraryProfile,
  configLibraryConflict,
  gatewayProfile,
  getClaude3pDir,
  isConfigLibraryApplied,
  readJsonObject,
  revertConfigLibraryProfile,
} from "~/apps/claude-desktop/config"

let home: string
let dir: string
let library: string
let profilePath: string
let metaPath: string
let topPath: string
let markerPath: string

const profileId = "82d540eb-07e1-4fb0-96ab-5acc71314c91"

/** Frozen v0.5.2 profile shape; only the temporary home is substituted. */
function reportedLegacyProfile(): Record<string, unknown> {
  return {
    inferenceProvider: "gateway",
    inferenceGatewayBaseUrl: "http://127.0.0.1:4141",
    inferenceGatewayApiKey: `__sealed__:v1:${Buffer.alloc(147).toString("base64")}`,
    inferenceGatewayAuthScheme: "bearer",
    disableDeploymentModeChooser: true,
    coworkEgressAllowedHosts: ["*"],
    allowedWorkspaceFolders: [path.join(home, "Claude")],
    disableEssentialTelemetry: true,
    disableNonessentialTelemetry: true,
    disableNonessentialServices: false,
    disableAutoUpdates: false,
    isLocalDevMcpEnabled: true,
    isDesktopExtensionEnabled: true,
    isDesktopExtensionDirectoryEnabled: true,
    isDesktopExtensionSignatureRequired: false,
    isClaudeCodeForDesktopEnabled: true,
  }
}

function seedReportedConfiguration() {
  const profile = JSON.stringify(reportedLegacyProfile())
  const meta = JSON.stringify({
    appliedId: profileId,
    entries: [{ id: profileId, name: "Default" }],
  })
  const top = JSON.stringify({
    deploymentMode: "3p",
    preferences: { coworkWebSearchEnabled: true },
  })
  fs.mkdirSync(library, { recursive: true })
  fs.writeFileSync(profilePath, profile)
  fs.writeFileSync(metaPath, meta)
  fs.writeFileSync(topPath, top)
  return { meta, profile, top }
}

function expectReportedFilesUnchanged(
  fixture: ReturnType<typeof seedReportedConfiguration>,
) {
  expect(fs.readFileSync(profilePath, "utf8")).toBe(fixture.profile)
  expect(fs.readFileSync(metaPath, "utf8")).toBe(fixture.meta)
  expect(fs.readFileSync(topPath, "utf8")).toBe(fixture.top)
  expect(fs.existsSync(markerPath)).toBe(false)
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cd-legacy-recovery-"))
  dir = getClaude3pDir(home)
  library = path.join(dir, "configLibrary")
  profilePath = path.join(library, `${profileId}.json`)
  metaPath = path.join(library, "_meta.json")
  topPath = path.join(dir, "claude_desktop_config.json")
  markerPath = path.join(dir, "maximal-routing.json")
})

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true })
})

describe("markerless v0.5.2 Claude Desktop profile after key sealing", () => {
  test("requires explicit Take over, preserves it, and restores it on disable", () => {
    const fixture = seedReportedConfiguration()
    const values = {
      ...gatewayProfile(home, "http://127.0.0.1:4141"),
      inferenceGatewayApiKey: "mxl_current_desktop_key",
    }

    // 1. Status and a normal enable stay conservative and side-effect free.
    expect(isConfigLibraryApplied(home, values)).toBe(false)
    expect(configLibraryConflict(home, values)).toBe("foreign-gateway-profile")
    expect(applyConfigLibraryProfile(home, values)).toMatchObject({
      conflict: "foreign-gateway-profile",
      wrote: false,
    })
    expect(configLibraryConflict(home, values)).toBe("foreign-gateway-profile")
    expectReportedFilesUnchanged(fixture)

    // 2. Explicit Take over creates a separate owned profile.
    const taken = applyConfigLibraryProfile(home, values, {
      overrideForeignGateway: true,
    })
    expect(taken).toMatchObject({ conflict: null, wrote: true })
    expect(taken.profileId).not.toBe(profileId)
    expect(fs.readFileSync(profilePath, "utf8")).toBe(fixture.profile)
    const takenMeta = readJsonObject(metaPath)
    const takenMarker = readJsonObject(markerPath)
    expect(takenMeta?.entries).toEqual([
      { id: profileId, name: "Default" },
      { id: taken.profileId, name: "maximal" },
    ])
    expect(takenMeta?.appliedId).toBe(taken.profileId)
    expect(takenMarker?.profileId).toBe(taken.profileId)
    expect(isConfigLibraryApplied(home, values)).toBe(true)
    expect(configLibraryConflict(home, values)).toBeNull()

    // 3. Disable removes only that profile and restores the legacy selection.
    expect(revertConfigLibraryProfile(home)).toMatchObject({ reverted: true })
    expect(fs.readFileSync(profilePath, "utf8")).toBe(fixture.profile)
    expect(readJsonObject(metaPath)).toEqual({
      appliedId: profileId,
      entries: [{ id: profileId, name: "Default" }],
    })
    expect(readJsonObject(topPath)).toEqual({
      deploymentMode: "3p",
      preferences: { coworkWebSearchEnabled: true },
    })
    expect(fs.existsSync(markerPath)).toBe(false)
    expect(fs.readdirSync(library).sort()).toEqual([
      `${profileId}.json`,
      "_meta.json",
    ])
  })
})
