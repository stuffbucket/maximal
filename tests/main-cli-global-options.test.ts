import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

interface DebugInfo {
  paths: {
    APP_DIR: string
    GITHUB_TOKEN_PATH: string
  }
}

const cwd = fileURLToPath(new URL("../", import.meta.url))
const tmpHome = path.join(os.tmpdir(), "maximal-test-foo")

afterAll(() => {
  fs.rmSync(tmpHome, { recursive: true, force: true })
})
const decoder = new TextDecoder()
// The preload removes the deprecated names; blank the new ones too.
const baseEnv = {
  ...process.env,
  MAXIMAL_CONFIG_DIR: "",
  MAXIMAL_GITHUB_OAUTH_APP: "",
  MAXIMAL_GITHUB_ENTERPRISE_URL: "",
}

const runDebug = (
  args: Array<string>,
  env: Record<string, string> = {},
): { info: DebugInfo; warnings: Array<string> } => {
  const result = Bun.spawnSync({
    cmd: [process.execPath, "run", "./src/main.ts", ...args, "debug", "--json"],
    cwd,
    env: { ...baseEnv, ...env },
  })
  const stdout = decoder.decode(result.stdout)
  const stderr = decoder.decode(result.stderr)

  if (result.exitCode !== 0) {
    throw new Error(
      `CLI command failed with exit code ${result.exitCode}\nstdout:\n${stdout}\nstderr:\n${stderr}`,
    )
  }

  return {
    info: JSON.parse(stdout) as DebugInfo,
    warnings: stderr.split("\n").filter((line) => line.includes("deprecated")),
  }
}

const runDebugJson = (...args: Array<string>): DebugInfo => runDebug(args).info

describe("root-level global CLI options", () => {
  test("supports --config-dir=value before the subcommand", () => {
    const { info, warnings } = runDebug([`--config-dir=${tmpHome}`])

    expect(info.paths.APP_DIR).toBe(tmpHome)
    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "github_token"),
    )
    expect(warnings).toEqual([])
  })

  test("--config-dir outranks MAXIMAL_CONFIG_DIR", () => {
    const { info } = runDebug([`--config-dir=${tmpHome}`], {
      MAXIMAL_CONFIG_DIR: path.join(tmpHome, "env"),
    })

    expect(info.paths.APP_DIR).toBe(tmpHome)
  })

  test("--api-home still works as a deprecated alias, with a warning", () => {
    const { info, warnings } = runDebug([`--api-home=${tmpHome}`])

    expect(info.paths.APP_DIR).toBe(tmpHome)
    expect(warnings).toEqual([
      "maximal: --api-home is deprecated; use --config-dir instead.",
    ])
  })

  test("supports --oauth-app=value before the subcommand", () => {
    const info = runDebugJson("--oauth-app=opencode")

    expect(path.basename(path.dirname(info.paths.GITHUB_TOKEN_PATH))).toBe(
      "opencode",
    )
    expect(path.basename(info.paths.GITHUB_TOKEN_PATH)).toBe("github_token")
  })

  test("supports --enterprise-url=value before the subcommand", () => {
    const info = runDebugJson("--enterprise-url=ghe.example.com")

    expect(path.basename(info.paths.GITHUB_TOKEN_PATH)).toBe("ent_github_token")
  })

  test("supports combining root-level global CLI options", () => {
    const info = runDebugJson(
      `--config-dir=${tmpHome}`,
      "--oauth-app=myapp",
      "--enterprise-url=ghe.example.com",
    )

    expect(info.paths.APP_DIR).toBe(tmpHome)
    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "myapp", "ent_github_token"),
    )
  })
})

describe("environment variables", () => {
  test("MAXIMAL_* names set the app folder, OAuth app and enterprise host", () => {
    const { info, warnings } = runDebug([], {
      MAXIMAL_CONFIG_DIR: tmpHome,
      MAXIMAL_GITHUB_OAUTH_APP: "myapp",
      MAXIMAL_GITHUB_ENTERPRISE_URL: "ghe.example.com",
    })

    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "myapp", "ent_github_token"),
    )
    expect(warnings).toEqual([])
  })

  test("deprecated COPILOT_API_* names still work, one warning each", () => {
    const { info, warnings } = runDebug([], {
      COPILOT_API_HOME: tmpHome,
      COPILOT_API_OAUTH_APP: "myapp",
      COPILOT_API_ENTERPRISE_URL: "ghe.example.com",
    })

    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "myapp", "ent_github_token"),
    )
    expect(warnings).toEqual([
      "maximal: COPILOT_API_HOME is deprecated; set MAXIMAL_CONFIG_DIR instead.",
      "maximal: COPILOT_API_ENTERPRISE_URL is deprecated; set MAXIMAL_GITHUB_ENTERPRISE_URL instead.",
      "maximal: COPILOT_API_OAUTH_APP is deprecated; set MAXIMAL_GITHUB_OAUTH_APP instead.",
    ])
  })

  test("MAXIMAL_CONFIG_DIR wins over a different COPILOT_API_HOME, with a warning", () => {
    const { info, warnings } = runDebug([], {
      MAXIMAL_CONFIG_DIR: tmpHome,
      COPILOT_API_HOME: path.join(tmpHome, "old"),
    })

    expect(info.paths.APP_DIR).toBe(tmpHome)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("using MAXIMAL_CONFIG_DIR")
  })
})
