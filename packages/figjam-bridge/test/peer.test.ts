// Who is behind a loopback connection, on each OS, with the OS calls answered
// by canned output (no real lsof, /proc, netstat or PowerShell runs here).
import { describe, expect, test } from "bun:test"

import { type PeerDeps, describePeer, identifyPeer } from "../src/peer"

const BRIDGE = 4150
const PEER = 52341
const SELF = 900

const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, "0")

const base = (over: Partial<PeerDeps>): PeerDeps => ({
  platform: "darwin",
  selfPid: SELF,
  run: () => Promise.reject(new Error("unexpected run")),
  readText: () => Promise.reject(new Error("unexpected read")),
  readdir: () => Promise.reject(new Error("unexpected readdir")),
  readlink: () => Promise.reject(new Error("unexpected readlink")),
  ...over,
})

describe("macOS", () => {
  const ps = [
    "    1     0 /sbin/launchd",
    "  200     1 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal",
    "  300   200 /bin/zsh",
    "  400   300 claude",
    "  500   400 /opt/homebrew/bin/bun",
    "  600   300 /opt/homebrew/bin/bun",
  ].join("\n")
  const commands = [
    "  500 bun /repo/packages/figjam-bridge/src/cli.ts status",
    "  600 bun /repo/packages/figjam-bridge/src/cli.ts status",
  ].join("\n")
  const run =
    (lsofPids: Array<number>) => (command: string, args: Array<string>) => {
      if (command === "lsof") {
        expect(args).toContain(`-iTCP:${PEER}`)
        return Promise.resolve(lsofPids.map((p) => `p${p}`).join("\n"))
      }
      return Promise.resolve(args.includes("pid=,command=") ? commands : ps)
    }

  test("names Claude Code from a parent, skipping the bridge's own end", async () => {
    const found = await identifyPeer(
      PEER,
      BRIDGE,
      base({ run: run([SELF, 500]) }),
    )
    expect(found).toEqual({
      label: "Claude Code",
      chain: ["bun", "claude", "zsh", "Terminal", "launchd"],
      sessionKey: "Claude Code:400",
    })
  })

  test("names the figjam CLI after the terminal it runs in", async () => {
    const found = await identifyPeer(PEER, BRIDGE, base({ run: run([600]) }))
    expect(found?.label).toBe("figjam CLI (Terminal)")
    expect(found?.sessionKey).toBe("figjam-cli:200")
  })

  test("a failing lookup identifies no one", async () => {
    expect(
      await identifyPeer(
        PEER,
        BRIDGE,
        base({ run: () => Promise.reject(new Error("no lsof")) }),
      ),
    ).toBeUndefined()
  })
})

describe("Linux", () => {
  const tcp = [
    "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode",
    // The bridge's own end: local port is the bridge's.
    `   0: 0100007F:${hex(BRIDGE)} 0100007F:${hex(PEER)} 01 00000000:00000000 00:00000000 00000000 0 0 11111`,
    // The caller's end.
    `   1: 0100007F:${hex(PEER)} 0100007F:${hex(BRIDGE)} 01 00000000:00000000 00:00000000 00000000 0 0 22222`,
  ].join("\n")
  const files: Record<string, string> = {
    "/proc/net/tcp": tcp,
    "/proc/net/tcp6": "header\n",
    "/proc/700/stat": "700 (node) S 650 700 700 0",
    "/proc/700/cmdline": "node\0/usr/lib/figjam-bridge/src/cli.ts\0status\0",
    "/proc/650/stat": "650 (codex) S 600 650 650 0",
    "/proc/650/cmdline": "codex\0",
    "/proc/600/stat": "600 (bash) S 1 600 600 0",
    "/proc/600/cmdline": "-bash\0",
    "/proc/1/stat": "1 (systemd) S 0 1 1 0",
  }
  const deps = base({
    platform: "linux",
    readText: (p) =>
      p in files ? Promise.resolve(files[p]) : Promise.reject(new Error(p)),
    readdir: (p) => {
      if (p === "/proc")
        return Promise.resolve(["1", "600", "650", "700", "self"])
      if (p === "/proc/700/fd") return Promise.resolve(["0", "5"])
      return Promise.reject(new Error("denied"))
    },
    readlink: (p) =>
      Promise.resolve(p === "/proc/700/fd/5" ? "socket:[22222]" : "pipe:[1]"),
  })

  test("follows the socket inode to its owner and up to Codex", async () => {
    expect(await identifyPeer(PEER, BRIDGE, deps)).toEqual({
      label: "Codex",
      chain: ["node", "codex", "bash", "systemd"],
      sessionKey: "Codex:650",
    })
  })

  test("a port nobody owns identifies no one", async () => {
    expect(await identifyPeer(1234, BRIDGE, deps)).toBeUndefined()
  })
})

describe("Windows", () => {
  const netstat = [
    "Active Connections",
    "  Proto  Local Address          Foreign Address        State           PID",
    `  TCP    127.0.0.1:${BRIDGE}         127.0.0.1:${PEER}      ESTABLISHED     ${SELF}`,
    `  TCP    127.0.0.1:${PEER}       127.0.0.1:${BRIDGE}        ESTABLISHED     4242`,
  ].join("\r\n")
  const processes = JSON.stringify([
    {
      ProcessId: 4242,
      ParentProcessId: 3000,
      Name: "python.exe",
      CommandLine: "python agent.py",
    },
    {
      ProcessId: 3000,
      ParentProcessId: 2000,
      Name: "cmd.exe",
      CommandLine: "cmd",
    },
    {
      ProcessId: 2000,
      ParentProcessId: 1000,
      Name: "WindowsTerminal.exe",
      CommandLine: null,
    },
    {
      ProcessId: 1000,
      ParentProcessId: 0,
      Name: "explorer.exe",
      CommandLine: null,
    },
  ])
  const deps = base({
    platform: "win32",
    selfPid: SELF,
    run: (command) =>
      Promise.resolve(command === "netstat" ? netstat : processes),
  })

  test("maps the port to a pid, then names it and its terminal", async () => {
    expect(await identifyPeer(PEER, BRIDGE, deps)).toEqual({
      label: "python (Windows Terminal)",
      chain: ["python", "cmd", "WindowsTerminal", "explorer"],
      sessionKey: "python:2000",
    })
  })
})

describe("describePeer", () => {
  test("never carries a pid, path or argument beyond the session key", () => {
    const peer = describePeer([
      { pid: 1, ppid: 0, name: "claude", command: "claude --secret x" },
    ])
    expect(JSON.stringify(peer)).not.toContain("secret")
  })
})
