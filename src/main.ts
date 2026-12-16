#!/usr/bin/env node

import { defineCommand, runMain, parseArgs } from "citty"

import { HELPER_SUBCOMMAND } from "./lib/auth/api-key-helper-tokens"
import { MCP_COMMAND, MCP_STDIO_SUBCOMMAND } from "./lib/mcp-stdio/command"
import { adoptMaximalEnv } from "./lib/platform/maximal-env"
import { INTERNAL_PLUGIN_RUNNER_COMMAND } from "./lib/plugins/runner/command"
import { BUILD_VERSION } from "./lib/update/build-info"

// Deprecated names become the new ones before anything reads them, so every
// process Maximal starts inherits only the new names.
adoptMaximalEnv()

function mcpStdioArguments(
  argv: ReadonlyArray<string>,
): Array<string> | undefined {
  let offset = -1
  if (argv[1] === MCP_COMMAND) offset = 1
  else if (argv[2] === MCP_COMMAND) offset = 2
  if (offset < 0 || argv[offset + 1] !== MCP_STDIO_SUBCOMMAND) return undefined
  const args = argv.slice(offset + 2)
  return args.some((arg) => arg === "--help" || arg === "-h") ? undefined : args
}

const stdioArgs = mcpStdioArguments(process.argv)
if (stdioArgs) {
  const { runMcpStdioFromArgv } = await import("./lib/mcp-stdio/adapter")
  process.exit(await runMcpStdioFromArgv(stdioArgs, process.env))
}

const internalRunnerInvocation =
  process.argv[1] === INTERNAL_PLUGIN_RUNNER_COMMAND
  || process.argv[2] === INTERNAL_PLUGIN_RUNNER_COMMAND
if (internalRunnerInvocation) {
  const { runInternalPluginRunner } = await import("./lib/plugins/runner/entry")
  try {
    await runInternalPluginRunner()
    process.disconnect?.()
    process.exit(0)
  } catch (error) {
    console.error("Plugin runner failed:", error)
    process.disconnect?.()
    process.exit(1)
  }
}

const cliArgs = {
  apiKeyHelper: {
    type: "string",
    description:
      "Legacy alias for `maximal api <client>`; the command written into"
      + " client configs. Prints the API key for an integrated client.",
  },
  "config-dir": {
    type: "string",
    description: "Maximal's app folder (sets MAXIMAL_CONFIG_DIR).",
  },
  "api-home": {
    type: "string",
    description: "Deprecated alias for --config-dir.",
  },
  "oauth-app": {
    type: "string",
    description: "OAuth app to sign in with (sets MAXIMAL_GITHUB_OAUTH_APP).",
  },
  "enterprise-url": {
    type: "string",
    description: "GitHub Enterprise host (sets MAXIMAL_GITHUB_ENTERPRISE_URL).",
  },
} as const

const args = parseArgs(process.argv, cliArgs)

// Set environment variables before loading other modules. A flag outranks the
// environment variable it sets.
if (typeof args["api-home"] === "string") {
  console.warn("maximal: --api-home is deprecated; use --config-dir instead.")
}
const configDir = args["config-dir"] ?? args["api-home"]
if (typeof configDir === "string") {
  process.env.MAXIMAL_CONFIG_DIR = configDir
}
if (typeof args["oauth-app"] === "string") {
  process.env.MAXIMAL_GITHUB_OAUTH_APP = args["oauth-app"]
}
if (typeof args["enterprise-url"] === "string") {
  process.env.MAXIMAL_GITHUB_ENTERPRISE_URL = args["enterprise-url"]
}

if (typeof args.apiKeyHelper === "string") {
  const { runApiKeyHelper } = await import("./lib/auth/api-key-helper")
  process.exit(runApiKeyHelper(args.apiKeyHelper))
}

// Subcommands are LAZY thunks: citty resolves `meta` for `--help`/usage but
// only invokes the matched command's loader. This keeps each invocation from
// paying the import cost of the others — e.g. `maximal api <client>` (invoked by
// clients via `sh -c` on every key fetch) must not load the proxy server,
// usage client, or auth stack it never touches.
const main = defineCommand({
  meta: {
    name: "maximal",
    version: BUILD_VERSION,
    description:
      "Local proxy that exposes GitHub Copilot as OpenAI- and Anthropic-compatible HTTP endpoints.",
  },
  subCommands: {
    auth: () => import("./auth").then((m) => m.auth),
    start: () => import("./start").then((m) => m.start),
    setup: () => import("./setup").then((m) => m.setup),
    app: () => import("./apps/cli").then((m) => m.appCommand),
    mcp: () => import("./mcp").then((m) => m.mcpCommand),
    // Keyed by HELPER_SUBCOMMAND so the on-disk `<bin> api <client>` token and
    // the command citty dispatches share one source of truth (no drift).
    [HELPER_SUBCOMMAND]: () => import("./apps/cli").then((m) => m.apiCommand),
    uninstall: () => import("./uninstall").then((m) => m.uninstall),
    "check-usage": () => import("./check-usage").then((m) => m.checkUsage),
    debug: () => import("./debug").then((m) => m.debug),
  },
  args: cliArgs,
})

await runMain(main)
