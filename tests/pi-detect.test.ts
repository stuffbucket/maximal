import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { detectPiInstallations } from "~/apps/pi/detect"

function replaceAfterMetadataCheck<T>(
  filePath: string,
  replacement: string,
  read: (
    fileSystem: Pick<
      typeof fs,
      "openSync" | "fstatSync" | "readSync" | "closeSync"
    >,
  ) => T,
): T {
  let replaced = false
  const fstatSync = ((fd: number) => {
    const stat = fs.fstatSync(fd)
    if (!replaced) {
      fs.renameSync(filePath, `${filePath}.validated`)
      fs.writeFileSync(filePath, replacement)
      replaced = true
    }
    return stat
  }) as typeof fs.fstatSync
  const result = read({
    openSync: fs.openSync,
    fstatSync,
    readSync: fs.readSync,
    closeSync: fs.closeSync,
  })
  expect(replaced).toBe(true)
  return result
}

describe("Pi installation discovery", () => {
  let directory: string
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "pi-detect-"))
  })
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  function options() {
    return {
      homeDir: directory,
      pathEnv: path.join(directory, "bin"),
      appDataDir: path.join(directory, "appdata"),
      platform: "linux" as const,
    }
  }
  function installation(
    root: string,
    name = "@earendil-works/pi-coding-agent",
    bin = "pi",
  ) {
    fs.mkdirSync(root, { recursive: true })
    const binary = path.join(root, bin)
    fs.mkdirSync(path.dirname(binary), { recursive: true })
    fs.writeFileSync(
      binary,
      `#!/bin/sh\ntouch '${path.join(directory, "executed")}'\n`,
      { mode: 0o755 },
    )
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name, version: "1.5.2", bin: { pi: bin } }),
    )
    return binary
  }
  test("rejects a coincidentally named pi without executing it", () => {
    const binary = installation(
      path.join(directory, "bin"),
      "unrelated-package",
    )
    expect(fs.existsSync(binary)).toBe(true)
    expect(detectPiInstallations(options())).toEqual([])
    expect(fs.existsSync(path.join(directory, "executed"))).toBe(false)
  })
  test("identifies a native distribution and a symlinked npm package, deduplicating by target", () => {
    const root = path.join(directory, "package")
    const binary = installation(root, undefined, "dist/cli.js")
    fs.mkdirSync(path.join(directory, "bin"))
    fs.symlinkSync(binary, path.join(directory, "bin", "pi"))
    const found = detectPiInstallations({
      ...options(),
      pathEnv: [path.join(directory, "bin"), path.join(directory, "bin")].join(
        ":",
      ),
    })
    expect(found).toEqual([{ path: fs.realpathSync(binary), version: "1.5.2" }])
    expect(fs.existsSync(path.join(directory, "executed"))).toBe(false)
  })
  test("finds the official managed installer without executing its launcher", () => {
    const agent = path.join(directory, ".pi", "agent")
    const version = "1.5.2"
    const release = path.join(
      agent,
      "install",
      "releases",
      version,
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
    )
    installation(release, undefined, "dist/cli.js")
    const launcher = path.join(agent, "bin", "pi")
    fs.mkdirSync(path.dirname(launcher), { recursive: true })
    fs.writeFileSync(
      launcher,
      "#!/bin/sh\necho this launcher must not run\nexit 77\n",
      { mode: 0o755 },
    )
    fs.mkdirSync(path.join(agent, "install"), { recursive: true })
    fs.writeFileSync(path.join(agent, "install", "current-version"), version)

    expect(detectPiInstallations(options())).toEqual([
      { path: fs.realpathSync(launcher), version },
    ])
    expect(fs.existsSync(path.join(directory, "executed"))).toBe(false)
  })

  test("finds mise distributions without executing their shims", () => {
    const binary = installation(
      path.join(
        directory,
        ".local",
        "share",
        "mise",
        "installs",
        "pi",
        "1.5.2",
        "pi",
      ),
    )
    expect(detectPiInstallations(options())).toEqual([
      { path: fs.realpathSync(binary), version: "1.5.2" },
    ])
  })
  test("handles Windows npm manifests instead of running cmd wrappers", () => {
    const npm = path.join(directory, "appdata", "npm")
    const binary = installation(
      path.join(npm, "node_modules", "@earendil-works", "pi-coding-agent"),
      undefined,
      "dist/cli.js",
    )
    expect(detectPiInstallations({ ...options(), platform: "win32" })).toEqual([
      { path: fs.realpathSync(binary), version: "1.5.2" },
    ])
  })
  test("rejects an oversized manifest swapped in after metadata validation", () => {
    const root = path.join(directory, "bin")
    installation(root)
    const manifest = path.join(root, "package.json")
    fs.writeFileSync(
      manifest,
      JSON.stringify({
        name: "unrelated-package",
        version: "1.5.2",
        bin: { pi: "pi" },
      }),
    )
    const replacement = JSON.stringify({
      name: "@earendil-works/pi-coding-agent",
      version: "9.9.9",
      bin: { pi: "pi" },
      padding: "x".repeat(131072),
    })
    expect(Buffer.byteLength(replacement)).toBeGreaterThan(131072)

    expect(
      replaceAfterMetadataCheck(manifest, replacement, (fileSystem) =>
        detectPiInstallations({ ...options(), fileSystem }),
      ),
    ).toEqual([])
  })
  test("rejects an oversized managed version swapped in after metadata validation", () => {
    const agent = path.join(directory, ".pi", "agent")
    const release = path.join(
      agent,
      "install",
      "releases",
      "1.5.2",
      "node_modules",
      "@earendil-works",
      "pi-coding-agent",
    )
    installation(release, undefined, "dist/cli.js")
    const launcher = path.join(agent, "bin", "pi")
    fs.mkdirSync(path.dirname(launcher), { recursive: true })
    fs.writeFileSync(launcher, "#!/bin/sh\nexit 77\n", { mode: 0o755 })
    const versionFile = path.join(agent, "install", "current-version")
    fs.writeFileSync(versionFile, "bad/version")
    const replacement = `1.5.2\n${"x".repeat(129)}`
    expect(Buffer.byteLength(replacement)).toBeGreaterThan(128)

    expect(
      replaceAfterMetadataCheck(versionFile, replacement, (fileSystem) =>
        detectPiInstallations({ ...options(), fileSystem }),
      ),
    ).toEqual([])
  })
  test("reuses an unchanged cached manifest without reading it again", () => {
    const root = path.join(directory, "bin")
    const binary = installation(root)
    expect(detectPiInstallations(options())).toEqual([
      { path: fs.realpathSync(binary), version: "1.5.2" },
    ])
    const readSync = (() => {
      throw new Error("unchanged manifest was read again")
    }) as typeof fs.readSync

    expect(
      detectPiInstallations({
        ...options(),
        fileSystem: {
          openSync: fs.openSync,
          fstatSync: fs.fstatSync,
          readSync,
          closeSync: fs.closeSync,
        },
      }),
    ).toEqual([{ path: fs.realpathSync(binary), version: "1.5.2" }])
  })
  test("rechecks changed manifests and tolerates malformed metadata", () => {
    const root = path.join(directory, "bin")
    installation(root)
    expect(detectPiInstallations(options()).length).toBe(1)
    fs.writeFileSync(path.join(root, "package.json"), "{invalid}")
    expect(detectPiInstallations(options())).toEqual([])
  })
})
