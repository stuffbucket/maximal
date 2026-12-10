import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

// Tauri's ACL generates no permissions for the shell's own commands, so the
// loopback-served Settings and Dashboard can invoke a command only when
// permissions/default.toml names it. A command registered without one is
// rejected at runtime ("not allowed by ACL"), and `safeInvoke` swallows that.

const REPO_ROOT = resolve(import.meta.dir, "..")
const SHELL_LIB_RS = readFileSync(
  resolve(REPO_ROOT, "shell/src-tauri/src/lib.rs"),
  "utf8",
)
const PERMISSIONS_TOML = readFileSync(
  resolve(REPO_ROOT, "shell/src-tauri/permissions/default.toml"),
  "utf8",
)

function registeredCommands(): Set<string> {
  const commands = new Set<string>()
  for (const match of SHELL_LIB_RS.matchAll(
    /generate_handler!\[([\s\S]*?)\]/g,
  )) {
    for (const name of match[1].split(",")) {
      const trimmed = name.trim()
      if (trimmed) commands.add(trimmed)
    }
  }
  return commands
}

function allowedCommands(): Map<string, string> {
  const byCommand = new Map<string, string>()
  for (const block of PERMISSIONS_TOML.split("[[permission]]").slice(1)) {
    const identifier = /identifier\s*=\s*"([^"]+)"/.exec(block)?.[1]
    const allow = /commands\.allow\s*=\s*\[([^\]]*)\]/.exec(block)?.[1] ?? ""
    for (const command of allow.matchAll(/"([^"]+)"/g)) {
      if (identifier && command[1]) byCommand.set(command[1], identifier)
    }
  }
  return byCommand
}

function defaultSet(): Set<string> {
  const list = /\[default\][\s\S]*?permissions\s*=\s*\[([\s\S]*?)\]/.exec(
    PERMISSIONS_TOML,
  )?.[1]
  return new Set([...(list ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]))
}

describe("shell command ACL", () => {
  test("the shell registers commands", () => {
    expect(registeredCommands().size).toBeGreaterThan(0)
  })

  test("every registered command has a permission in the default set", () => {
    const allowed = allowedCommands()
    const defaults = defaultSet()
    const missing = [...registeredCommands()].filter((command) => {
      const identifier = allowed.get(command)
      return identifier === undefined || !defaults.has(identifier)
    })
    expect(missing).toEqual([])
  })
})
