/**
 * Contract-lock for the COMMITTED static update manifest
 * (site/public/updates/manifest.json), which the desktop app's upgrade check
 * reads (src/lib/update/update-check.ts → parseManifestVersion, which reads
 * channels.<c>.version). A hand-edit that breaks the schema would silently
 * regress the app's update banner, so this locks it against the actual
 * committed bytes.
 */

import { describe, expect, test } from "bun:test"

import {
  MANIFEST_SCHEMA_VERSION,
  type UpdateManifest,
} from "../scripts/updates-manifest"
import committedManifestJson from "../site/public/updates/manifest.json"
import { parseManifestVersion } from "../src/lib/update/update-check"

// Widen the imported JSON literal to the declared contract type so channel
// lookups type-check against the schema, not the exact committed shape.
const manifest = committedManifestJson as UpdateManifest
const RAW = JSON.stringify(manifest)
const stable = manifest.channels.stable

describe("committed static update manifest", () => {
  test("is a schema-2 document with a stable channel", () => {
    expect(manifest.schema).toBe(MANIFEST_SCHEMA_VERSION)
    expect(stable).toBeDefined()
  })

  test("satisfies the DESKTOP updater's parseManifestVersion (app upgrade path)", () => {
    // The app reads ONLY channels.stable.version; a clean X.Y.Z must parse so
    // the update banner can compare against the running build.
    const version = parseManifestVersion(RAW, "stable")
    expect(version).toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/)
    // And it must equal the channel's own `version` field (no leading v).
    expect(version).toBe(stable.version)
  })

  test("names a real download for the stable channel", () => {
    // mxml.sh's download buttons read channels.stable.downloads.
    const urls = Object.values(stable.downloads ?? {}).map((d) => d.url)
    expect(urls.some((url) => /^https:\/\/.*\.dmg$/u.test(url))).toBe(true)
    for (const url of urls) expect(url).toMatch(/^https:\/\//u)
  })
})
