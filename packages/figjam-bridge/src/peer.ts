/**
 * Who is on the other end of a loopback HTTP call, as far as the operating
 * system can tell: the process that owns the caller's socket, and the chain
 * of parents above it. Nothing here trusts what the caller says about itself.
 *
 * - macOS: `lsof` maps the caller's port to a pid, `ps` lists the processes.
 * - Linux: `/proc/net/tcp{,6}` maps the port to an inode, `/proc/<pid>/fd`
 *   to the owner, `/proc/<pid>/stat` and `cmdline` to its parents.
 * - Windows: `netstat -ano` maps the port to a pid, PowerShell's
 *   `Win32_Process` lists the processes.
 *
 * Every OS call goes through `PeerDeps`, so tests answer them with canned
 * output instead of running them.
 */

export interface PeerDeps {
  platform: NodeJS.Platform
  /** Runs a program and returns its stdout; rejects when it fails. */
  run: (command: string, args: Array<string>) => Promise<string>
  readText: (path: string) => Promise<string>
  readdir: (path: string) => Promise<Array<string>>
  readlink: (path: string) => Promise<string>
  /** This process's pid: its own end of the socket is never the caller. */
  selfPid: number
}

export interface ProcInfo {
  pid: number
  ppid: number
  /** The executable's base name without `.exe`. */
  name: string
  /** The command line, when the OS gave one. */
  command: string
}

/** The caller as the bridge reports it. Never holds a pid, path or argument. */
export interface PeerProcess {
  /** What to show: "Claude Code", "figjam CLI (Terminal)", "python3". */
  label: string
  /** Names from the calling process up to its root, for the Sessions view. */
  chain: Array<string>
  /** Tells one running agent from another; the same for all its calls. */
  sessionKey: string
}

const MAX_DEPTH = 10

const baseName = (value: string): string => {
  const last = value.split(/[\\/]/).at(-1) ?? value
  return last.replace(/\.exe$/i, "")
}

const hex = (port: number): string =>
  port.toString(16).toUpperCase().padStart(4, "0")

/** The first `count - 1` whitespace-separated fields, then the rest of the line. */
function splitFields(line: string, count: number): Array<string> | undefined {
  const fields: Array<string> = []
  let rest = line.trim()
  while (fields.length < count - 1) {
    const end = rest.search(/\s/)
    if (end <= 0) return undefined
    fields.push(rest.slice(0, end))
    rest = rest.slice(end).trimStart()
  }
  fields.push(rest)
  return fields
}

const parseInteger = (value: string | undefined): number | undefined => {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : undefined
}

/** The pid that owns `peerPort`'s socket to the bridge, or undefined. */
export async function findPeerPid(
  peerPort: number,
  bridgePort: number,
  deps: PeerDeps,
): Promise<number | undefined> {
  switch (deps.platform) {
    case "darwin": {
      const out = await deps.run("lsof", [
        "-nP",
        `-iTCP:${peerPort}`,
        "-sTCP:ESTABLISHED",
        "-Fp",
      ])
      const pids = out
        .split("\n")
        .filter((line) => line.startsWith("p"))
        .map((line) => parseInteger(line.slice(1)))
        .filter((pid): pid is number => pid !== undefined)
      return pids.find((pid) => pid !== deps.selfPid) ?? pids[0]
    }
    case "win32": {
      const out = await deps.run("netstat", ["-ano", "-p", "TCP"])
      const pids: Array<number> = []
      for (const line of out.split(/\r?\n/)) {
        const cols = line.trim().split(/\s+/)
        if (cols[0] !== "TCP" || cols[3] !== "ESTABLISHED") continue
        if (!cols[1]?.endsWith(`:${peerPort}`)) continue
        if (!cols[2]?.endsWith(`:${bridgePort}`)) continue
        const pid = parseInteger(cols[4])
        if (pid !== undefined) pids.push(pid)
      }
      return pids.find((pid) => pid !== deps.selfPid) ?? pids[0]
    }
    default: {
      return findLinuxPid(peerPort, bridgePort, deps)
    }
  }
}

/** The inodes of the caller's own socket rows in /proc/net/tcp and tcp6. */
async function socketInodes(
  peerPort: number,
  bridgePort: number,
  deps: PeerDeps,
): Promise<Set<string>> {
  const inodes = new Set<string>()
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text: string
    try {
      text = await deps.readText(table)
    } catch {
      continue
    }
    for (const line of text.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/)
      // The caller's own row: its local port is the peer port, its remote the bridge's.
      const mine =
        cols[1]?.endsWith(`:${hex(peerPort)}`)
        && cols[2]?.endsWith(`:${hex(bridgePort)}`)
      if (mine && cols[9] && cols[9] !== "0") inodes.add(cols[9])
    }
  }
  return inodes
}

async function ownsSocket(
  pid: number,
  inodes: Set<string>,
  deps: PeerDeps,
): Promise<boolean> {
  let fds: Array<string>
  try {
    fds = await deps.readdir(`/proc/${pid}/fd`)
  } catch {
    return false
  }
  for (const fd of fds) {
    try {
      const target = await deps.readlink(`/proc/${pid}/fd/${fd}`)
      const inode = /^socket:\[(\d+)\]$/.exec(target)?.[1]
      if (inode && inodes.has(inode)) return true
    } catch {
      // The descriptor closed while we looked.
    }
  }
  return false
}

async function findLinuxPid(
  peerPort: number,
  bridgePort: number,
  deps: PeerDeps,
): Promise<number | undefined> {
  const inodes = await socketInodes(peerPort, bridgePort, deps)
  if (inodes.size === 0) return undefined
  const owners: Array<number> = []
  for (const entry of await deps.readdir("/proc")) {
    const pid = parseInteger(entry)
    if (pid !== undefined && (await ownsSocket(pid, inodes, deps)))
      owners.push(pid)
  }
  return owners.find((pid) => pid !== deps.selfPid) ?? owners[0]
}

/** Windows: PowerShell lists every process. */
async function windowsTable(deps: PeerDeps): Promise<Map<number, ProcInfo>> {
  const map = new Map<number, ProcInfo>()
  const out = await deps.run("powershell", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress",
  ])
  const parsed: unknown = JSON.parse(out)
  const rows: Array<unknown> = Array.isArray(parsed) ? parsed : [parsed]
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue
    const pid: unknown = Reflect.get(row, "ProcessId")
    if (typeof pid !== "number") continue
    const ppid: unknown = Reflect.get(row, "ParentProcessId")
    const name: unknown = Reflect.get(row, "Name")
    const command: unknown = Reflect.get(row, "CommandLine")
    map.set(pid, {
      pid,
      ppid: typeof ppid === "number" ? ppid : 0,
      name: baseName(typeof name === "string" ? name : ""),
      command: typeof command === "string" ? command : "",
    })
  }
  return map
}

/** macOS (and any other BSD-like): one `ps` over every process. */
async function psTable(deps: PeerDeps): Promise<Map<number, ProcInfo>> {
  const map = new Map<number, ProcInfo>()
  const out = await deps.run("ps", ["-axo", "pid=,ppid=,comm="])
  const commands = await deps
    .run("ps", ["-axo", "pid=,command="])
    .catch(() => "")
  const full = new Map<number, string>()
  for (const line of commands.split("\n")) {
    const f = splitFields(line, 2)
    const pid = parseInteger(f?.[0])
    if (f && pid !== undefined) full.set(pid, f[1])
  }
  for (const line of out.split("\n")) {
    const f = splitFields(line, 3)
    const pid = parseInteger(f?.[0])
    if (!f || pid === undefined) continue
    map.set(pid, {
      pid,
      ppid: Number(f[1]),
      name: baseName(f[2]),
      command: full.get(pid) ?? "",
    })
  }
  return map
}

/** A lookup from pid to process, reading the OS only as far as asked. */
export function processLookup(
  deps: PeerDeps,
): (pid: number) => Promise<ProcInfo | undefined> {
  if (deps.platform === "linux") {
    return async (pid) => {
      try {
        const stat = await deps.readText(`/proc/${pid}/stat`)
        // "pid (comm) S ppid ...": comm may hold spaces and parentheses.
        const open = stat.indexOf("(")
        const close = stat.lastIndexOf(")")
        const ppid = Number(stat.slice(close + 2).split(" ")[1])
        let command = ""
        try {
          command = (await deps.readText(`/proc/${pid}/cmdline`))
            .split("\0")
            .join(" ")
            .trim()
        } catch {
          // Unreadable command line: the name still identifies it.
        }
        return {
          pid,
          ppid: Number.isInteger(ppid) ? ppid : 0,
          name: stat.slice(open + 1, close),
          command,
        }
      } catch {
        return undefined
      }
    }
  }
  let table: Promise<Map<number, ProcInfo>> | undefined
  const load = () =>
    deps.platform === "win32" ? windowsTable(deps) : psTable(deps)
  return async (pid) => {
    table ??= load()
    try {
      return (await table).get(pid)
    } catch {
      return undefined
    }
  }
}

const KNOWN_AGENTS: ReadonlyArray<[RegExp, string]> = [
  [/^claude(-code)?$/i, "Claude Code"],
  [/^codex(-cli)?$/i, "Codex"],
]

const TERMINALS: ReadonlyArray<[RegExp, string]> = [
  [/^(apple_)?terminal$/i, "Terminal"],
  [/^iterm2?$/i, "iTerm"],
  [/^(ghostty|wezterm-gui|alacritty|kitty|hyper|warp)$/i, ""],
  [/^windowsterminal$/i, "Windows Terminal"],
  [/^(gnome-terminal-server|konsole|xterm)$/i, ""],
]

const FIGJAM_CLI =
  /figjam-bridge[\\/]src[\\/]cli|[\\/]figjam(?:\.exe|\.cmd)?(?:\s|$)/

/** Names the caller from its process chain (the caller first). */
export function describePeer(chain: ReadonlyArray<ProcInfo>): PeerProcess {
  const names = chain.map((p) => p.name)
  const agent = chain.find((p) =>
    KNOWN_AGENTS.some(([pattern]) => pattern.test(p.name)),
  )
  if (agent) {
    const label =
      KNOWN_AGENTS.find(([pattern]) => pattern.test(agent.name))?.[1]
      ?? agent.name
    return { label, chain: names, sessionKey: `${label}:${agent.pid}` }
  }
  const first = chain[0]
  const terminal = chain.find((p) => TERMINALS.some(([r]) => r.test(p.name)))
  const terminalName =
    terminal
    && (TERMINALS.find(([r]) => r.test(terminal.name))?.[1] || terminal.name)
  if (FIGJAM_CLI.test(first.command)) {
    return {
      label: terminalName ? `figjam CLI (${terminalName})` : "figjam CLI",
      chain: names,
      sessionKey: `figjam-cli:${terminal?.pid ?? first.ppid}`,
    }
  }
  return {
    label: terminalName ? `${first.name} (${terminalName})` : first.name,
    chain: names,
    sessionKey: `${first.name}:${terminal?.pid ?? first.ppid}`,
  }
}

/** Finds and describes the process behind a loopback connection. */
export async function identifyPeer(
  peerPort: number,
  bridgePort: number,
  deps: PeerDeps,
): Promise<PeerProcess | undefined> {
  try {
    const pid = await findPeerPid(peerPort, bridgePort, deps)
    if (pid === undefined) return undefined
    const lookup = processLookup(deps)
    const chain: Array<ProcInfo> = []
    const seen = new Set<number>()
    for (
      let next: number | undefined = pid;
      next !== undefined && next > 0 && !seen.has(next);
      next = chain.at(-1)?.ppid
    ) {
      seen.add(next)
      const info = await lookup(next)
      if (!info) break
      chain.push(info)
      if (chain.length >= MAX_DEPTH) break
    }
    return chain.length > 0 ? describePeer(chain) : undefined
  } catch {
    return undefined
  }
}

/** The real operating system, each call bounded to two seconds. */
export function systemDeps(): PeerDeps {
  return {
    platform: process.platform,
    selfPid: process.pid,
    run: async (command, args) => {
      const child = Bun.spawn([command, ...args], {
        stdout: "pipe",
        stderr: "ignore",
        stdin: "ignore",
        timeout: 2000,
      })
      const out = await new Response(child.stdout).text()
      await child.exited
      // lsof exits 1 for "no match": its (empty) output is the answer.
      return out
    },
    readText: (path) => Bun.file(path).text(),
    readdir: async (path) => (await import("node:fs/promises")).readdir(path),
    readlink: async (path) => (await import("node:fs/promises")).readlink(path),
  }
}
