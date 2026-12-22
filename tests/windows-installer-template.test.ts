/**
 * PR-time contract test for the Windows install path.
 *
 * Doesn't run anything; that needs Windows. The Windows smoke workflow
 * (.github/workflows/windows-shell-dev.yml) installs through install.ps1 and
 * checks the result. This guards the contract between the pieces:
 *
 *   - install.ps1 installs the full app: it downloads the release's NSIS
 *     installer (`maximal-<TAG>-windows-x64-setup.exe`) and its `.sha256`,
 *     verifies the hash before running it, runs it silently, and makes
 *     `maximal` resolvable in the current session
 *   - the NSIS hooks run user-path.ps1 after every install and before a
 *     non-update uninstall
 *   - user-path.ps1 edits the unexpanded user PATH, broadcasts the change,
 *     and retires the old CLI-only install without running its
 *     `maximal uninstall`
 *   - the script ships as a Windows-only bundle resource
 */

import { describe, expect, it } from "bun:test"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dir, "..")
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), "utf8")

const INSTALL = read("build/windows/install.ps1")
const HOOKS = read("shell/src-tauri/windows/hooks.nsh")
const USER_PATH = read("shell/src-tauri/windows/user-path.ps1")

describe("install.ps1", () => {
  it("declares PS 5.1 and strict mode", () => {
    expect(INSTALL).toContain("#Requires -Version 5.1")
    expect(INSTALL).toContain("Set-StrictMode -Version Latest")
    expect(INSTALL).toContain("$ErrorActionPreference = 'Stop'")
  })

  it("downloads the release's NSIS installer, not the CLI zip", () => {
    expect(INSTALL).toContain("maximal-$Version-windows-x64-setup.exe")
    expect(INSTALL).toContain("$setupName.sha256")
    expect(INSTALL).not.toContain("windows-x64.zip")
    expect(INSTALL).not.toContain("Expand-Archive")
  })

  it("verifies SHA-256 before running the installer", () => {
    const verify = INSTALL.indexOf("Verify-Sha256 -File $setupPath")
    const run = INSTALL.indexOf("Start-Process -FilePath $setupPath")
    expect(verify).toBeGreaterThan(-1)
    expect(run).toBeGreaterThan(verify)
  })

  it("runs the installer silently and fails on a non-zero exit", () => {
    expect(INSTALL).toContain("$installerArgs = @('/S')")
    expect(INSTALL).toContain("$installerArgs += '/R'")
    expect(INSTALL).toContain("if ($installer.ExitCode -ne 0)")
  })

  it("makes `maximal` resolvable in this session without a restart", () => {
    const run = INSTALL.indexOf("Start-Process -FilePath $setupPath")
    const refresh = INSTALL.lastIndexOf("Update-SessionPath")
    const resolve = INSTALL.indexOf("Get-Command maximal")
    expect(refresh).toBeGreaterThan(run)
    expect(resolve).toBeGreaterThan(refresh)
    expect(INSTALL).toContain(
      "[Environment]::GetEnvironmentVariable('Path', 'User')",
    )
    expect(INSTALL).not.toContain("open a NEW shell")
  })

  it("owns no install files, PATH writes or uninstaller of its own", () => {
    expect(INSTALL).not.toContain("SetEnvironmentVariable")
    expect(INSTALL).not.toContain("Register-ArpEntry")
    expect(INSTALL).not.toContain("uninstall --force")
    expect(INSTALL).not.toContain("Register-ScheduledTask")
  })
})

describe("NSIS hooks", () => {
  it("adds the install dir to PATH after every install and update", () => {
    const post = HOOKS.slice(HOOKS.indexOf("!macro NSIS_HOOK_POSTINSTALL"))
    expect(post).toContain('-Action Add -InstallDir "$INSTDIR"')
    expect(HOOKS).toContain(String.raw`-File "$INSTDIR\windows\user-path.ps1"`)
  })

  it("removes it before an uninstall, but not during an update", () => {
    const pre = HOOKS.slice(HOOKS.indexOf("!macro NSIS_HOOK_PREUNINSTALL"))
    const guard = pre.indexOf("${If} $UpdateMode <> 1")
    const remove = pre.indexOf("-Action Remove")
    expect(guard).toBeGreaterThan(-1)
    expect(remove).toBeGreaterThan(guard)
  })
})

describe("user-path.ps1", () => {
  it("edits the unexpanded user PATH and keeps it expandable", () => {
    expect(USER_PATH).toContain("DoNotExpandEnvironmentNames")
    expect(USER_PATH).toContain("RegistryValueKind]::ExpandString")
    expect(USER_PATH).not.toContain("SetEnvironmentVariable")
  })

  it("broadcasts the change so new terminals see it", () => {
    expect(USER_PATH).toContain("$WM_SETTINGCHANGE = 0x1A")
    expect(USER_PATH).toContain("'Environment'")
  })

  it("retires the CLI-only install without running its uninstall", () => {
    expect(USER_PATH).toContain(String.raw`'Programs\maximal'`)
    expect(USER_PATH).toContain("Remove-Item -LiteralPath $LegacyDir -Recurse")
    expect(USER_PATH).not.toContain("uninstall --force")
    // The Add/Remove Programs key is shared with the app's installer.
    expect(USER_PATH).not.toContain("Remove-Item -LiteralPath $ArpKey")
  })
})

describe("Windows bundle config", () => {
  it("ships user-path.ps1 on Windows only", () => {
    const windows = JSON.parse(
      read("shell/src-tauri/tauri.windows.conf.json"),
    ) as { bundle: { resources: Array<string> } }
    const base = JSON.parse(read("shell/src-tauri/tauri.conf.json")) as {
      bundle: { resources: Array<string> }
    }
    // A platform config replaces the base resources list, so it must repeat
    // every base resource.
    for (const resource of base.bundle.resources) {
      expect(windows.bundle.resources).toContain(resource)
    }
    expect(windows.bundle.resources).toContain("windows/user-path.ps1")
    expect(base.bundle.resources).not.toContain("windows/user-path.ps1")
  })
})
