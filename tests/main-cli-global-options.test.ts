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
// Start each run with Maximal's variables unset.
const baseEnv = {
  ...process.env,
  MAXIMAL_CONFIG_DIR: "",
  MAXIMAL_GITHUB_OAUTH_APP: "",
  MAXIMAL_GITHUB_ENTERPRISE_URL: "",
}

const runDebug = (
  args: Array<string>,
  env: Record<string, string> = {},
): DebugInfo => {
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

  return JSON.parse(stdout) as DebugInfo
}

describe("root-level global CLI options", () => {
  test("supports --config-dir=value before the subcommand", () => {
    const info = runDebug([`--config-dir=${tmpHome}`])

    expect(info.paths.APP_DIR).toBe(tmpHome)
    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "github_token"),
    )
  })

  test("--config-dir outranks MAXIMAL_CONFIG_DIR", () => {
    const info = runDebug([`--config-dir=${tmpHome}`], {
      MAXIMAL_CONFIG_DIR: path.join(tmpHome, "env"),
    })

    expect(info.paths.APP_DIR).toBe(tmpHome)
  })

  test("supports --oauth-app=value before the subcommand", () => {
    const info = runDebug(["--oauth-app=opencode"])

    expect(path.basename(path.dirname(info.paths.GITHUB_TOKEN_PATH))).toBe(
      "opencode",
    )
    expect(path.basename(info.paths.GITHUB_TOKEN_PATH)).toBe("github_token")
  })

  test("supports --enterprise-url=value before the subcommand", () => {
    const info = runDebug(["--enterprise-url=ghe.example.com"])

    expect(path.basename(info.paths.GITHUB_TOKEN_PATH)).toBe("ent_github_token")
  })

  test("supports combining root-level global CLI options", () => {
    const info = runDebug([
      `--config-dir=${tmpHome}`,
      "--oauth-app=myapp",
      "--enterprise-url=ghe.example.com",
    ])

    expect(info.paths.APP_DIR).toBe(tmpHome)
    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "myapp", "ent_github_token"),
    )
  })
})

describe("environment variables", () => {
  test("MAXIMAL_* names set the app folder, OAuth app and enterprise host", () => {
    const info = runDebug([], {
      MAXIMAL_CONFIG_DIR: tmpHome,
      MAXIMAL_GITHUB_OAUTH_APP: "myapp",
      MAXIMAL_GITHUB_ENTERPRISE_URL: "ghe.example.com",
    })

    expect(info.paths.GITHUB_TOKEN_PATH).toBe(
      path.join(tmpHome, "myapp", "ent_github_token"),
    )
  })
})
