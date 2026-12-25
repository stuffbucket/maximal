/* eslint-disable complexity, max-lines, max-lines-per-function, max-params -- the whole bridge is one file sharing module-level state. */
/**
 * The FigJam bridge as a library: `startBridge()` starts it, and returns a
 * handle to stop, observe and pair it. bridge.ts is the CLI entry.
 *
 * Bridge between a local agent (curl, Claude Code, the figjam CLI) and the Maximal
 * Agent FigJam plugin. Each plugin panel connects here over a WebSocket when
 * its "Let Claude Code drive this board" switch is on; tool calls POSTed to
 * /tool run in that board through the plugin's own tools and return their
 * result.
 *
 * Several boards can be connected at once. Each panel has a short id (shown
 * in the panel and in GET /status). With one board connected, calls go to it;
 * with more, pass `board` (an id, file key, or file name) in the POST body or
 * as ?board= on GET /tools.
 *
 *   bun run figjam:bridge             # listens on 127.0.0.1:4150
 *   curl -s localhost:4150/status     # lists connected boards
 *   curl -s localhost:4150/tools      # tool schemas, as the plugin reports them
 *   curl -s localhost:4150/tool -d '{"name":"get_board","input":{},"board":"k3x9qa"}'
 *
 * export_png images are written to <data>/figjam/exports/ and returned as file paths
 * (add "inline": true to the POST body to keep the base64 too). create_image
 * calls with a `url` and no `base64` are fetched here first, since the plugin
 * itself can only reach the hosts its manifest allows.
 *
 * Agents name themselves with "agent" in the POST body (or an X-Agent header);
 * the plugin tags the board changes each call makes with "agent:<name>".
 * Write tools run one at a time per board, in arrival order; reads run
 * concurrently. GET /changes?board=&since=&wait= returns the board's change
 * feed (long-polls up to 25 s). POST /claims takes advisory locks on node ids
 * or an area; another agent's write that touches them gets 409.
 *
 * Loopback only, keyed, and paired. Each bridge has a relay key (32 random
 * bytes, `BridgeHandle.relayKey`), held in memory only; the process hosting
 * the bridge stamps it into the Figma plugin it writes, and the panel offers
 * it as its WebSocket subprotocol. An upgrade to /plugin without that key is
 * refused (403) before a socket exists, so a page that merely shares the
 * plugin iframe's opaque `Origin: null` (a sandboxed frame, a data: URL) can't
 * even ask to pair. Behind the key, a panel pairs by approval: its first hello
 * (no token, or one the bridge doesn't know) becomes a pending request named
 * after the panel instance; `bun run figjam -- approve`
 * (or POST /pair/approve) mints a per-client token that the panel keeps and
 * sends in later hellos. Only token hashes are stored, in
 * <data>/figjam/clients.json (mode 0600); `bun run figjam -- forget <clientId>`
 * revokes one. A pending socket gets nothing but pairing messages.
 *
 * The HTTP API needs the bridge admin token (<data>/figjam/pairing-token,
 * mode 0600; the figjam CLI sends it for you) as `Authorization: Bearer <token>`
 * and refuses any request with an Origin header, so no web page can reach it.
 * GET /status without the token answers only {ok, version, paired: false}.
 * The panel's chat storage runs over the paired socket ("chats" /
 * "chats-reply").
 */

import type { Server, ServerWebSocket } from "bun"

import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import {
  chmod,
  mkdir,
  open,
  readFile,
  rename,
  rm,
  stat,
  unlink,
} from "node:fs/promises"
import path from "node:path"

import {
  ChatStore,
  StoreError,
  dataDir as defaultDataDir,
  loadPairingToken,
  pairingTokenPath,
} from "./chats-store"
import { type PeerProcess, identifyPeer, systemDeps } from "./peer"

const BRIDGE_VERSION = "0.7.0"
let timeoutMs: number
// Set by startBridge: this process hosts at most one bridge at a time.
let PORT = 4150
let PREFERRED_PORT = 4150
let VERBOSE = false
let KIND: BridgeKind = "standalone"
let DATA_DIR = ""
let EXPORT_DIR = ""
let BRIDGE_STARTED_AT = 0
// This bridge's relay key, as bytes for the constant-time check. Memory only:
// never logged, written, or returned by the HTTP API or status().
let RELAY_KEY = Buffer.alloc(0)
let emit: (event: BridgeEvent) => void = () => {}
const MAX_FETCH_BYTES = 20 * 1024 * 1024

interface Pending {
  sent: boolean
  resolve: (value: Response) => void
  timer: ReturnType<typeof setTimeout>
  name: string
  started: number
  inline: boolean
  board: Board
}

interface PluginInfo {
  version?: string
  build?: string
  loadedAt?: string
}

type Json = Record<string, unknown>

interface Board {
  /** When the panel last sent anything (ms since the epoch). */
  seen: number
  /** Round trip of the last answered ping, ms. */
  latencyMs: number | null
  /** A ping still waiting for its pong. */
  probe: { id: string; at: number } | null
  /** The last ping went unanswered past its deadline. */
  silent: boolean
  priorToolId: string | null
  late: Map<string, number>
  id: string
  ws: ServerWebSocket<SocketData>
  info: Json
  plugin?: PluginInfo
  tools: Array<unknown>
  connectedAt: string
  clientId: string
}

// Set once the socket's hello arrives: id when paired, pairId while pending.
interface SocketData {
  id?: string
  pairId?: string
}

// A message from a panel's socket, as parsed (fields depend on `type`).
interface SocketMessage extends Json {
  type?: string
  id?: string
  session?: unknown
  ok?: boolean
  result?: unknown
  error?: string
  board?: Json
  plugin?: PluginInfo
  tools?: Array<unknown>
  token?: unknown
  reqId?: unknown
  op?: unknown
}

// One change, as the sandbox reported it, stamped with the bridge's seq.
interface ChangeEntry extends Json {
  seq: number
  at: string
  actor: string
}

// Advisory lock an agent takes on nodes (ids) or an area (rect) of a board.
interface Claim {
  id: string
  board: string
  agent: string
  ids: Array<string>
  rect: { pageId?: string; x: number; y: number; w: number; h: number } | null
  ttl: number
  note: string | null
  createdAt: string
  expiresAt: string
}

// Per-board state that outlives a socket: keyed by the panel's boardId (so a
// plugin re-run keeps the change log and claims), else by the session id.
interface BoardState {
  seq: number
  changes: Array<ChangeEntry>
  waiters: Set<() => void>
  writeTail: Promise<void>
  claims: Map<string, Claim>
}

const MAX_CHANGES = 5_000
const MAX_WAIT_S = 25
const DEFAULT_CLAIM_TTL = 120
const MAX_CLAIM_TTL = 900
const READ_TOOL =
  /^(?:get_|find_|list_|board_tree$|read_markup$|review_layout$|export_png$)/

const boards = new Map<string, Board>()
const states = new Map<string, BoardState>()
// Last time each agent called the bridge (ms); claims lapse ttl after it.
const agentSeen = new Map<string, number>()

// Agent sessions: one per running agent (its verified process, else what it
// calls itself), ended by AGENT_SESSION_IDLE_MS without a call. Only a
// session's first call raises `agent-joined`.
const AGENT_SESSION_IDLE_MS = 30 * 60_000
const MAX_AGENT_SESSIONS = 256
const agentSessions = new Map<string, number>()
// Who owns a peer port, for a few seconds: a keep-alive connection reuses its
// port, and each lookup runs OS tools.
const PEER_CACHE_MS = 10_000
const MAX_PEER_LOOKUPS = 4
const peerLookups = new Map<
  number,
  { at: number; result: Promise<PeerProcess | undefined> }
>()
let activeLookups = 0
let lookUpPeer: (
  peerPort: number,
  bridgePort: number,
) => Promise<PeerProcess | undefined> = (peerPort, bridgePort) =>
  identifyPeer(peerPort, bridgePort, systemDeps())

/** What an agent calls itself, cleaned for display: one short line. */
function selfReportedName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  // eslint-disable-next-line no-control-regex -- strips control characters from a caller-supplied name.
  const clean = value.replaceAll(/[\u0000-\u001F\u007F]/g, " ").trim()
  return clean ? clean.slice(0, 40) : undefined
}

function peerOf(request: Request, srv: Server<SocketData>): number | undefined {
  const peer = srv.requestIP(request)
  if (!peer || !/^(?:127\.|::1$|::ffff:127\.)/.test(peer.address))
    return undefined
  return peer.port
}

/**
 * An authenticated HTTP caller made a call: raise `agent-joined` when it
 * starts a session. Never delays the call: the lookup runs beside it. The
 * name it gives itself rides along only as a claim, next to the process the
 * operating system found, and an unidentified caller's claim is not passed on.
 */
function noteAgent(
  request: Request,
  srv: Server<SocketData>,
  claimed: unknown,
): void {
  const peerPort = peerOf(request, srv)
  if (peerPort === undefined) return
  const now = Date.now()
  let lookup = peerLookups.get(peerPort)
  if (!lookup || now - lookup.at > PEER_CACHE_MS) {
    if (activeLookups >= MAX_PEER_LOOKUPS) return
    activeLookups++
    const result = lookUpPeer(peerPort, PORT)
      .catch(() => undefined)
      .finally(() => {
        activeLookups--
      })
    lookup = { at: now, result }
    peerLookups.set(peerPort, lookup)
    if (peerLookups.size > MAX_AGENT_SESSIONS) {
      const oldest = peerLookups.keys().next().value
      if (oldest !== undefined) peerLookups.delete(oldest)
    }
  }
  const agent = selfReportedName(claimed)
  void lookup.result.then((process) => {
    const key = process ? process.sessionKey : `unidentified:${agent ?? ""}`
    const at = Date.now()
    const last = agentSessions.get(key)
    agentSessions.delete(key)
    agentSessions.set(key, at)
    if (agentSessions.size > MAX_AGENT_SESSIONS) {
      const oldest = agentSessions.keys().next().value
      if (oldest !== undefined) agentSessions.delete(oldest)
    }
    if (last !== undefined && at - last < AGENT_SESSION_IDLE_MS) return
    emit({
      type: "agent-joined",
      ...(process ? { process: process.label, chain: process.chain } : {}),
      ...(process && agent ? { agent } : {}),
    })
  })
}
let chats!: ChatStore
const pending = new Map<string, Pending>()
let seq = 0
// Tool use, for `BridgeStatus.activity`: the latest tool's name and when a
// call last began or ended. Never a call's input or result.
let lastTool: string | null = null
let lastToolAt: number | null = null
const MAX_TOOL_NAME = 80
const TOOL_ACTIVITY_TTL_MS = 5 * 60 * 1000

function toolName(entry: Pending): string {
  return entry.name.slice(0, MAX_TOOL_NAME)
}

function beginTool(id: string, entry: Pending): void {
  pending.set(id, entry)
  lastTool = toolName(entry)
  lastToolAt = entry.started
  emit({ type: "tool-started", name: lastTool, board: entry.board.id })
}

function endTool(id: string): void {
  const entry = pending.get(id)
  if (!entry || !pending.delete(id)) return
  lastTool = toolName(entry)
  lastToolAt = Date.now()
  emit({
    type: "tool-finished",
    name: lastTool,
    board: entry.board.id,
  })
}

function toolActivity() {
  const now = Date.now()
  const fresh = [...pending.values()].filter(
    (entry) => now < entry.started + TOOL_ACTIVITY_TTL_MS,
  )
  const starts = fresh.map((entry) => entry.started)
  return {
    inFlight: fresh.length,
    startedAtMs: starts.length > 0 ? Math.min(...starts) : null,
    expiresAtMs:
      starts.length > 0 ? Math.max(...starts) + TOOL_ACTIVITY_TTL_MS : null,
    lastActivityAtMs: lastToolAt,
    lastTool,
  }
}

const log = (line: string) =>
  console.log(`${new Date().toISOString().slice(11, 19)} ${line}`)

// Development-only detail (bind attempts, hello outcomes, refused callers).
// Off unless startBridge is given `verbose` or MAXIMAL_FIGJAM_BRIDGE_DEBUG=1, so a
// production bridge logs only what it always has. Never log a token here.
const debug = (line: string) => {
  if (VERBOSE) log(`debug ${line}`)
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

// A plugin-reported field as text: strings as-is, numbers and booleans
// stringified, anything else (missing, or not a scalar) the fallback.
function text(value: unknown, fallback: string): string {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean")
    return String(value)
  return fallback
}

// Constant-time token check. Never log the token.
function tokenMatches(candidate: unknown): boolean {
  if (typeof candidate !== "string" || !candidate) return false
  // Re-read each time so `bun run figjam -- admin-token --rotate` takes effect without a restart.
  const a = Buffer.from(candidate.trim())
  const b = Buffer.from(loadPairingToken({ dataDir: DATA_DIR }))
  if (a.length !== b.length) {
    timingSafeEqual(b, b)
    return false
  }
  return timingSafeEqual(a, b)
}

function bearer(request: Request): string | null {
  // Header values arrive trimmed, so the token starts at a non-space.
  const m = /^Bearer\s+(\S.*)$/i.exec(
    request.headers.get("authorization") ?? "",
  )
  return m ? m[1] : null
}

/** A relay key: 32 random bytes as base64url (a valid subprotocol token). */
const RELAY_KEY_PATTERN = /^[\w-]{43}$/
// A browser offers a handful of subprotocols at most; don't scan an unbounded list.
const MAX_OFFERED_PROTOCOLS = 8

/** A fresh relay key for a bridge (`BridgeOptions.relayKey`). */
export function createRelayKey(): string {
  return randomBytes(32).toString("base64url")
}

// The subprotocol that is this bridge's relay key, if the upgrade offers it.
// Constant-time per candidate, every candidate checked. Never log a candidate.
function offeredRelayKey(request: Request): string | undefined {
  const offered = (request.headers.get("sec-websocket-protocol") ?? "")
    .split(",", MAX_OFFERED_PROTOCOLS)
    .map((value) => value.trim())
  let found: string | undefined
  for (const candidate of offered) {
    const bytes = Buffer.from(candidate)
    const same =
      bytes.length === RELAY_KEY.length
      && RELAY_KEY.length > 0
      && timingSafeEqual(bytes, RELAY_KEY)
    if (same && !found) found = candidate
  }
  return found
}

function label(b: Board): string {
  return `[${b.id} ${text(b.info.name, "?")}]`
}

// ── Panel pairing (approve once) ─────────────────────────────────────────
// A paired client is one panel install (per Figma user): its token's SHA-256
// is kept in clients.json, never the token itself. Never log a token.

interface PairedClient {
  id: string
  hash: string // sha256 hex of the client token
  label: string
  createdAt: string
  lastSeen: string
}

interface HelloMsg {
  priorToolId?: unknown
  session?: unknown
  token?: unknown
  user?: unknown
  board?: Json
  plugin?: PluginInfo
  tools?: Array<unknown>
}

interface PairRequest {
  requestId: string
  name: string // the panel's instance name (its session, e.g. "grumpy-urchin"): a label, not a secret
  ws: ServerWebSocket<SocketData>
  hello: HelloMsg
  board: string
  fileKey: string | null
  boardId: string | null
  user: string | null
  createdAt: number
  timer: ReturnType<typeof setTimeout>
}

/** How long a pairing request waits for an answer (`startBridge`'s
 *  `pairTtlS`). */
let PAIR_TTL_S = 300
const MAX_PAIR_REQUESTS = 3
const pairRequests = new Map<string, PairRequest>()

// What happened to recent requests, by instance name, so approve/deny can say
// "already paired" or "expired" instead of a bare "not found".
type PairOutcome =
  | { outcome: "approved"; at: number; board: string; clientId: string }
  | { outcome: "denied" | "expired"; at: number; board: string }
  | { outcome: "replaced"; at: number; board: string; replacedBy: string }
const pairHistory = new Map<string, PairOutcome>()

function remember(name: string, entry: PairOutcome): void {
  pairHistory.delete(name)
  pairHistory.set(name, entry)
  while (pairHistory.size > 50)
    pairHistory.delete(pairHistory.keys().next().value as string)
}

function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  return `at ${new Date(at).toLocaleTimeString()}`
}
const clientsPath = () => path.join(DATA_DIR, "figjam", "clients.json")
const clientsLockPath = () => `${clientsPath()}.lock`
const CLIENTS_LOCK_TIMEOUT_MS = 10_000
const INCOMPLETE_LOCK_STALE_MS = 30_000
let clients: Array<PairedClient> = []

interface ClientsLockOwner {
  pid: number
  token: string
  createdAtMs: number
}

function errorCode(error: unknown): string | undefined {
  return isObject(error) && typeof error.code === "string" ?
      error.code
    : undefined
}

async function readClients(): Promise<Array<PairedClient>> {
  let source: string
  try {
    source = await readFile(clientsPath(), "utf8")
  } catch (error) {
    if (errorCode(error) === "ENOENT") return []
    throw error
  }
  const value = JSON.parse(source) as { clients?: Array<unknown> }
  return Array.isArray(value.clients) ?
      value.clients.filter(
        (c): c is PairedClient =>
          isObject(c) && typeof c.hash === "string" && typeof c.id === "string",
      )
    : []
}

async function loadClients(): Promise<Array<PairedClient>> {
  try {
    return await readClients()
  } catch (error) {
    log(
      `couldn't read ${clientsPath()}: ${error instanceof Error ? error.message : String(error)}`,
    )
    return []
  }
}

async function writeClients(next: Array<PairedClient>): Promise<void> {
  const file = clientsPath()
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${randomBytes(8).toString("hex")}`
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(temp, "wx", 0o600)
    await handle.writeFile(`${JSON.stringify({ clients: next }, null, 2)}\n`)
    await handle.sync()
    await handle.close()
    handle = undefined
    await rename(temp, file)
    await chmod(file, 0o600)
  } finally {
    await handle?.close().catch(() => {})
    await unlink(temp).catch((error: unknown) => {
      if (errorCode(error) !== "ENOENT") throw error
    })
  }
}

function lockOwner(value: unknown): ClientsLockOwner | undefined {
  if (
    !isObject(value)
    || !Number.isInteger(value.pid)
    || typeof value.pid !== "number"
    || value.pid <= 0
    || typeof value.token !== "string"
    || !/^[a-f0-9]{32}$/.test(value.token)
    || typeof value.createdAtMs !== "number"
  )
    return undefined
  return {
    pid: value.pid,
    token: value.token,
    createdAtMs: value.createdAtMs,
  }
}

async function readLockOwner(
  lock: string,
): Promise<ClientsLockOwner | undefined> {
  try {
    return lockOwner(
      JSON.parse(await readFile(path.join(lock, "owner.json"), "utf8")),
    )
  } catch {
    return undefined
  }
}

export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) !== "ESRCH"
  }
}

/**
 * Move an abandoned lock aside without letting two cleaners remove a newer
 * owner's lock. The deterministic tombstone stays as a fence for contenders
 * that observed the old owner before the rename.
 */
async function clearStaleClientsLock(lock: string): Promise<boolean> {
  let details: Awaited<ReturnType<typeof stat>>
  try {
    details = await stat(lock)
  } catch (error) {
    return errorCode(error) === "ENOENT"
  }
  const owner = await readLockOwner(lock)
  const stale =
    owner ?
      !processIsAlive(owner.pid)
    : Date.now() - details.mtimeMs > INCOMPLETE_LOCK_STALE_MS
  if (!stale) return false
  const fingerprint =
    owner?.token
    ?? createHash("sha256")
      .update(`${details.dev}:${details.ino}:${details.mtimeMs}`)
      .digest("hex")
      .slice(0, 32)
  try {
    await rename(lock, `${lock}.stale-${fingerprint}`)
    return true
  } catch (error) {
    if (["EEXIST", "ENOENT", "ENOTEMPTY"].includes(errorCode(error) ?? ""))
      return false
    throw error
  }
}

async function acquireClientsLock(): Promise<() => Promise<void>> {
  const lock = clientsLockPath()
  await mkdir(path.dirname(lock), { recursive: true })
  const owner: ClientsLockOwner = {
    pid: process.pid,
    token: randomBytes(16).toString("hex"),
    createdAtMs: Date.now(),
  }
  const deadline = Date.now() + CLIENTS_LOCK_TIMEOUT_MS
  while (true) {
    try {
      await mkdir(lock, { mode: 0o700 })
      try {
        const ownerFile = path.join(lock, "owner.json")
        const handle = await open(ownerFile, "wx", 0o600)
        try {
          await handle.writeFile(`${JSON.stringify(owner)}\n`)
          await handle.sync()
        } finally {
          await handle.close()
        }
      } catch (error) {
        await rm(lock, { recursive: true, force: true })
        throw error
      }
      return async () => {
        const current = await readLockOwner(lock)
        if (current?.token === owner.token)
          await rm(lock, { recursive: true, force: true })
      }
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error
      if (await clearStaleClientsLock(lock)) continue
      if (Date.now() >= deadline)
        throw new Error(`Timed out waiting for ${lock}.`)
      await Bun.sleep(10 + Math.floor(Math.random() * 20))
    }
  }
}

async function changeClients<T>(
  change: (current: Array<PairedClient>) => {
    next: Array<PairedClient>
    result: T
  },
): Promise<T> {
  const release = await acquireClientsLock()
  try {
    const current = await readClients()
    const { next, result } = change(current)
    if (next !== current) await writeClients(next)
    clients = next
    return result
  } finally {
    await release()
  }
}

const sha256 = (value: string) => createHash("sha256").update(value).digest()

// Constant-time: compares against every stored hash, no early exit.
function matchingClient(
  current: Array<PairedClient>,
  candidate: string,
): PairedClient | undefined {
  const h = sha256(candidate.trim())
  let found: PairedClient | undefined
  for (const c of current) {
    const stored = Buffer.from(c.hash, "hex")
    if (stored.length === h.length && timingSafeEqual(stored, h) && !found)
      found = c
  }
  return found
}

async function authenticateClient(
  candidate: unknown,
): Promise<PairedClient | undefined> {
  if (typeof candidate !== "string" || !candidate) return undefined
  const now = new Date().toISOString()
  return changeClients((current) => {
    const found = matchingClient(current, candidate)
    if (!found) return { next: current, result: undefined }
    const newer =
      Date.parse(found.lastSeen) > Date.parse(now) ? found.lastSeen : now
    if (newer === found.lastSeen) return { next: current, result: found }
    const updated = { ...found, lastSeen: newer }
    return {
      next: current.map((client) => (client === found ? updated : client)),
      result: updated,
    }
  })
}

const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null

function helloUser(hello: HelloMsg): string | null {
  return str(hello.user) ?? (isObject(hello.user) ? str(hello.user.name) : null)
}

function pairView(r: PairRequest) {
  return {
    requestId: r.requestId,
    name: r.name,
    board: r.board,
    fileKey: r.fileKey,
    boardId: r.boardId,
    user: r.user,
    createdAt: new Date(r.createdAt).toISOString(),
    expiresInSec: Math.max(
      0,
      Math.round(PAIR_TTL_S - (Date.now() - r.createdAt) / 1000),
    ),
  }
}

function dropPairRequest(r: PairRequest): void {
  clearTimeout(r.timer)
  pairRequests.delete(r.requestId)
  if (r.ws.data.pairId === r.requestId) r.ws.data.pairId = undefined
}

function startPairRequest(
  ws: ServerWebSocket<SocketData>,
  hello: HelloMsg,
  reason: "no-token" | "unknown-token",
): void {
  // An unknown token usually means the panel was paired with another bridge
  // profile (or its pairing was revoked): worth a line when developing.
  if (reason === "unknown-token") {
    debug(
      "hello carried a token this bridge does not know (another profile, or the pairing was forgotten); treating it as a new pairing request",
    )
  }
  const info = isObject(hello.board) ? hello.board : {}
  const boardId = str(info.boardId)
  // The panel's instance name is what the user confirms in the CLI. Older
  // panels don't send one; give them one.
  const name = (
    str(hello.session) ?? `panel-${randomBytes(2).toString("hex")}`
  ).toLowerCase()
  // A newer request from the same board (or a re-hello on this socket)
  // replaces the older one.
  for (const other of pairRequests.values()) {
    if (other.ws === ws || (boardId && other.boardId === boardId)) {
      dropPairRequest(other)
      if (other.name !== name)
        remember(other.name, {
          outcome: "replaced",
          at: Date.now(),
          board: other.board,
          replacedBy: name,
        })
      if (other.ws !== ws)
        other.ws.close(4000, "replaced by a newer pairing request")
    }
  }
  // Two pending requests must never share a name, or approving one by name
  // could approve the other: refuse the newer.
  if ([...pairRequests.values()].some((r) => r.name === name)) {
    log(`pairing request refused: name ${name} is already pending`)
    ws.send(JSON.stringify({ type: "pair-name-in-use", name }))
    ws.close(4409, "name in use")
    return
  }
  if (pairRequests.size >= MAX_PAIR_REQUESTS) {
    log(`pairing request refused: ${MAX_PAIR_REQUESTS} already pending`)
    ws.send(JSON.stringify({ type: "pair-busy", retryAfterSec: PAIR_TTL_S }))
    ws.close(4429, "too many pending pairing requests")
    return
  }
  const requestId = `q${randomBytes(6).toString("hex")}`
  const r: PairRequest = {
    requestId,
    name,
    ws,
    hello,
    board: str(info.name) ?? str(info.fileName) ?? "untitled board",
    fileKey: str(info.fileKey),
    boardId,
    user: helloUser(hello),
    createdAt: Date.now(),
    timer: setTimeout(() => {
      if (pairRequests.get(requestId) !== r) return
      dropPairRequest(r)
      remember(name, { outcome: "expired", at: Date.now(), board: r.board })
      log(`pairing request ${name} expired`)
      emit({ type: "pair-expired", name })
      ws.send(JSON.stringify({ type: "pair-expired" }))
      ws.close(4408, "pairing request expired")
    }, PAIR_TTL_S * 1000),
  }
  pairRequests.set(requestId, r)
  ws.data.pairId = requestId
  ws.send(
    JSON.stringify({
      type: "pair-pending",
      requestId,
      name,
      expiresInSec: PAIR_TTL_S,
      reason,
      version: BRIDGE_VERSION,
    }),
  )
  emit({
    type: "pair-requested",
    name,
    ...(r.user ? { user: r.user } : {}),
    board: r.board,
  })
  // An app bridge is reached through its Maximal; a standalone one only by its port.
  const portFlag = KIND === "app" ? "" : ` --port ${PORT}`
  const who = r.user ? ` · ${r.user}` : ""
  log(
    `Pairing request: ${name} · board "${r.board}"${r.fileKey ? ` (${r.fileKey})` : ""}${who} · approve: bun run figjam -- approve ${name}${portFlag}`,
  )
}

// Finds the request a CLI/HTTP call means: by name, or the only one pending.
// A miss explains what happened to that name instead of a bare "not found".
function findPairRequest(
  rawName: unknown,
  action: "approve" | "deny",
): { request: PairRequest } | { response: Response } {
  const name = typeof rawName === "string" ? rawName.trim().toLowerCase() : ""
  const pending = [...pairRequests.values()].map((r) => pairView(r))
  if (!name) {
    if (pairRequests.size === 1)
      return { request: pairRequests.values().next().value as PairRequest }
    if (pairRequests.size === 0)
      return {
        response: json(
          {
            ok: false,
            error: "No panel is waiting for approval right now.",
            pending,
          },
          404,
        ),
      }
    return {
      response: json(
        {
          ok: false,
          error:
            "Several panels are waiting: pass the name shown in the panel's window title.",
          pending,
        },
        409,
      ),
    }
  }
  for (const r of pairRequests.values())
    if (r.name === name) return { request: r }
  return { response: explainMissing(name, action, pending) }
}

function explainMissing(
  name: string,
  action: "approve" | "deny",
  pending: Array<ReturnType<typeof pairView>>,
): Response {
  const connected = boards.get(name)
  const past = pairHistory.get(name)
  if (connected || past?.outcome === "approved") {
    const clientId =
      connected?.clientId
      ?? (past?.outcome === "approved" ? past.clientId : undefined)
    const when =
      past?.outcome === "approved" ?
        `was approved ${ago(past.at)}`
      : "is already paired"
    const state =
      connected ? "and is connected" : "but isn't connected right now"
    const status = `${name} ${when} (client ${clientId ?? "unknown"}) ${state}.`
    // Approving twice is a no-op, not an error.
    if (action === "approve")
      return json({
        ok: true,
        alreadyPaired: true,
        name,
        clientId,
        message: `${status} Nothing to do.`,
      })
    return json(
      {
        ok: false,
        error: `${status} To revoke it: bun run figjam -- forget ${clientId ?? "<clientId>"}`,
        pending,
      },
      409,
    )
  }
  if (past?.outcome === "denied") {
    return json(
      {
        ok: false,
        error: `${name}'s request was denied ${ago(past.at)}. The panel can ask again from Settings → Ask again.`,
        pending,
      },
      410,
    )
  }
  if (past?.outcome === "expired") {
    return json(
      {
        ok: false,
        error: `${name}'s request expired ${ago(past.at)} (requests last ${PAIR_TTL_S >= 60 ? `${Math.round(PAIR_TTL_S / 60)} min` : `${PAIR_TTL_S}s`}). In the panel: Settings → Ask again, then approve the name it shows.`,
        pending,
      },
      410,
    )
  }
  if (past?.outcome === "replaced") {
    return json(
      {
        ok: false,
        error: `${name}'s request was replaced ${ago(past.at)} by a newer one from the same board: ${past.replacedBy}.`,
        pending,
      },
      410,
    )
  }
  return json(
    {
      ok: false,
      error: `No pairing request from ${name} has reached this bridge since it started (${new Date(BRIDGE_STARTED_AT).toLocaleTimeString()}). Check the name in the panel's window title, and that "Let Claude Code drive this board" is on.`,
      pending,
    },
    404,
  )
}

async function approvePairRequest(r: PairRequest): Promise<PairedClient> {
  dropPairRequest(r)
  const token = randomBytes(32).toString("base64url")
  const now = new Date().toISOString()
  const client = await changeClients((current) => {
    let id: string
    do id = `c${randomBytes(4).toString("hex")}`
    while (current.some((entry) => entry.id === id))
    const added: PairedClient = {
      id,
      hash: sha256(token).toString("hex"),
      label: `${r.user ? `${r.user} · ` : ""}${r.name} · first paired on "${r.board}"`,
      createdAt: now,
      lastSeen: now,
    }
    return { next: [...current, added], result: added }
  })
  remember(r.name, {
    outcome: "approved",
    at: Date.now(),
    board: r.board,
    clientId: client.id,
  })
  log(`approved pairing ${client.id} (${client.label})`)
  r.ws.send(
    JSON.stringify({
      type: "paired",
      version: BRIDGE_VERSION,
      token,
      clientId: client.id,
    }),
  )
  emit({ type: "paired", name: r.name, clientId: client.id })
  admit(r.ws, r.hello, client, "approval")
  return client
}

async function forgetClient(clientId: string): Promise<boolean> {
  const forgotten = await changeClients((current) => {
    const next = current.filter((client) => client.id !== clientId)
    return {
      next: next.length === current.length ? current : next,
      result: next.length !== current.length,
    }
  })
  if (!forgotten) return false
  for (const b of boards.values()) {
    if (b.clientId !== clientId) continue
    boards.delete(b.id)
    emitDisconnected(b)
    failPending(b, "The panel's pairing was revoked.")
    b.ws.send(JSON.stringify({ type: "unpaired" }))
    b.ws.close(4401, "pairing revoked")
  }
  log(`forgot paired client ${clientId}`)
  return true
}

// What GET /pair returns: pending requests and paired clients (never hashes).
function pairList() {
  const connected = new Map<string, Array<string>>()
  for (const b of boards.values())
    connected.set(b.clientId, [...(connected.get(b.clientId) ?? []), b.id])
  return {
    pending: [...pairRequests.values()].map((r) => pairView(r)),
    clients: clients.map(({ hash: _hash, ...c }) => ({
      ...c,
      boards: connected.get(c.id) ?? [],
    })),
  }
}

// Approve or deny a pending request by name (or the only one pending): what
// POST /pair/approve and /pair/deny answer, and what the BridgeHandle returns.
async function pairAction(
  action: "approve" | "deny",
  name: unknown,
): Promise<PairResult> {
  const found = findPairRequest(name, action)
  if ("response" in found) {
    const body = (await found.response.json()) as Json
    return { ...body, ok: body.ok === true, status: found.response.status }
  }
  const r = found.request
  if (action === "approve") {
    const client = await approvePairRequest(r)
    return {
      ok: true,
      status: 200,
      clientId: client.id,
      label: client.label,
      name: r.name,
      board: r.board,
      fileKey: r.fileKey,
    }
  }
  dropPairRequest(r)
  remember(r.name, { outcome: "denied", at: Date.now(), board: r.board })
  log(`denied pairing request ${r.name} (board "${r.board}")`)
  emit({ type: "pair-denied", name: r.name })
  r.ws.send(JSON.stringify({ type: "pair-denied" }))
  r.ws.close(4403, "pairing denied")
  return { ok: true, status: 200, denied: pairView(r) }
}

async function handlePair(request: Request, url: URL): Promise<Response> {
  if (url.pathname === "/pair" && request.method === "GET") {
    return json(pairList())
  }
  if (request.method !== "POST")
    return json(
      {
        error:
          "Use GET /pair or POST /pair/approve | /pair/deny | /pair/forget.",
      },
      405,
    )
  let body: Json = {}
  try {
    const text = await request.text()
    if (text.trim()) body = JSON.parse(text) as Json
  } catch {
    return json({ ok: false, error: "Body must be JSON." }, 400)
  }
  if (url.pathname === "/pair/approve" || url.pathname === "/pair/deny") {
    const { status, ...result } = await pairAction(
      url.pathname === "/pair/approve" ? "approve" : "deny",
      body.name,
    )
    return json(result, status)
  }
  if (url.pathname === "/pair/forget") {
    const id = str(body.clientId)
    if (!id) return json({ ok: false, error: "Body must be {clientId}." }, 400)
    return (await forgetClient(id)) ?
        json({ ok: true })
      : json({ ok: false, error: `No paired client ${id}.` }, 404)
  }
  return json({ error: "Not found." }, 404)
}

// Registers a paired socket as a board (the old paired-hello path).
function admit(
  ws: ServerWebSocket<SocketData>,
  msg: HelloMsg,
  client: PairedClient,
  via: "token" | "approval",
): void {
  // Older panels don't send a session; give them one so they still work.
  const id =
    typeof msg.session === "string" && msg.session ? msg.session : `p${++seq}`
  const previous = boards.get(id)
  ws.data.id = id
  const b: Board = {
    seen: Date.now(),
    latencyMs: null,
    probe: null,
    silent: false,
    priorToolId: str(msg.priorToolId),
    late: new Map(),
    id,
    ws,
    info: isObject(msg.board) ? msg.board : {},
    plugin: msg.plugin,
    tools: Array.isArray(msg.tools) ? msg.tools : [],
    connectedAt: new Date().toISOString(),
    clientId: client.id,
  }
  boards.set(id, b)
  // Register the new socket first so the old one's close handler ignores it.
  if (previous && previous.ws !== ws) {
    emitDisconnected(previous)
    failPending(previous, "The board reconnected.")
    previous.ws.close(
      4000,
      "replaced by a newer connection from the same panel",
    )
  }
  // A new panel session on the same board (plugin re-run) replaces the old one.
  const boardKey =
    typeof b.info.boardId === "string" && b.info.boardId ? b.info.boardId : null
  if (boardKey) {
    for (const other of boards.values()) {
      if (other === b || other.info.boardId !== boardKey) continue
      boards.delete(other.id)
      emitDisconnected(other)
      failPending(other, "The board reconnected from a new panel.")
      other.ws.close(4000, "replaced by a newer connection from the same board")
      log(`${label(other)} replaced by session ${id}`)
    }
  }
  const v =
    b.plugin ?
      `v${b.plugin.version} build ${b.plugin.build}`
    : "unknown version"
  emit({
    type: "board-connected",
    name: id,
    board: text(b.info.name, "") || undefined,
    via,
  })
  log(
    `${label(b)} connected · client ${client.id} · page ${text(b.info.page, "?")} · plugin ${v} · ${b.tools.length} tools · ${boards.size} board(s)`,
  )
}

function emitDisconnected(b: Board): void {
  emit({
    type: "board-disconnected",
    name: b.id,
    board: text(b.info.name, "") || undefined,
  })
}

function summary(b: Board) {
  let inFlight = 0
  for (const entry of pending.values()) if (entry.board === b) inFlight++
  const st = stateOf(b)
  return {
    id: b.id,
    ...b.info,
    plugin: b.plugin ?? null,
    inFlight,
    connectedAt: b.connectedAt,
    clientId: b.clientId,
    changesSeq: st.seq,
    claims: liveClaims(st).length,
    lastSeenAt: new Date(b.seen).toISOString(),
    pingLatencyMs: b.latencyMs,
    responsive: !b.silent,
  }
}

const boardSummaries = () => [...boards.values()].map((b) => summary(b))

function stateKey(b: Board): string {
  return typeof b.info.boardId === "string" && b.info.boardId ?
      b.info.boardId
    : b.id
}

function stateOf(b: Board): BoardState {
  const key = stateKey(b)
  let st = states.get(key)
  if (!st) {
    st = {
      seq: 0,
      changes: [],
      waiters: new Set(),
      writeTail: Promise.resolve(),
      claims: new Map(),
    }
    states.set(key, st)
  }
  return st
}

// ---------------------------------------------------------------- change log

function recordChanges(b: Board, msg: Json): number {
  const st = stateOf(b)
  const list = Array.isArray(msg.changes) ? msg.changes : []
  const target = isObject(msg.target) ? msg.target : {}
  const at = new Date().toISOString()
  for (const change of list) {
    if (!isObject(change)) continue
    st.changes.push({
      ...change,
      seq: ++st.seq,
      at,
      actor: typeof change.actor === "string" ? change.actor : "user",
      pageId: change.pageId ?? target.pageId ?? null,
    })
  }
  if (st.changes.length > MAX_CHANGES)
    st.changes.splice(0, st.changes.length - MAX_CHANGES)
  for (const wake of st.waiters) wake()
  return list.length
}

async function handleChanges(url: URL): Promise<Response> {
  const picked = pickBoard(url.searchParams.get("board"))
  if ("response" in picked) return picked.response
  const st = stateOf(picked.board)
  const since = Math.max(0, Number(url.searchParams.get("since") ?? 0) || 0)
  const wait = Math.min(
    MAX_WAIT_S,
    Math.max(0, Number(url.searchParams.get("wait") ?? 0) || 0),
  )
  const limit = Math.min(
    MAX_CHANGES,
    Math.max(1, Number(url.searchParams.get("limit") ?? 1000) || 1000),
  )
  if (wait > 0 && st.seq <= since) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer)
        st.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, wait * 1000)
      st.waiters.add(done)
    })
  }
  const newer = st.changes.filter((c) => c.seq > since)
  const page = newer.slice(0, limit)
  const oldest = st.changes[0]?.seq ?? st.seq + 1
  return json({
    board: picked.board.id,
    seq: page.at(-1)?.seq ?? st.seq,
    latest: st.seq,
    more: newer.length > page.length,
    // Some changes after `since` were dropped from the ring buffer.
    truncated: since + 1 < oldest && st.seq > since,
    changes: page,
  })
}

// ---------------------------------------------------------------- claims

function claimExpiry(c: Claim): number {
  return (
    Math.max(Date.parse(c.createdAt), agentSeen.get(c.agent) ?? 0)
    + c.ttl * 1000
  )
}

function liveClaims(st: BoardState): Array<Claim> {
  const now = Date.now()
  const live: Array<Claim> = []
  for (const [id, c] of st.claims) {
    const expires = claimExpiry(c)
    if (expires <= now) st.claims.delete(id)
    else {
      c.expiresAt = new Date(expires).toISOString()
      live.push(c)
    }
  }
  return live
}

function touchAgent(agent: string): void {
  agentSeen.set(agent, Date.now())
}

function rectsOverlap(
  a: NonNullable<Claim["rect"]>,
  b: NonNullable<Claim["rect"]>,
): boolean {
  if (a.pageId && b.pageId && a.pageId !== b.pageId) return false
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  )
}

// Node ids a tool input touches: id, ids, nodeId, sectionId and expect.revs
// keys, also inside batch calls. Plus any x/y points it places things at.
function touched(
  name: unknown,
  input: unknown,
  ids = new Set<string>(),
  points: Array<{ x: number; y: number }> = [],
) {
  if (!isObject(input)) return { ids, points }
  if (name === "batch" && Array.isArray(input.calls)) {
    for (const call of input.calls)
      if (isObject(call)) touched(call.name, call.input, ids, points)
  }
  for (const key of ["id", "nodeId", "sectionId"])
    if (typeof input[key] === "string") ids.add(input[key])
  if (Array.isArray(input.ids))
    for (const id of input.ids) if (typeof id === "string") ids.add(id)
  if (isObject(input.expect) && isObject(input.expect.revs))
    for (const id of Object.keys(input.expect.revs)) ids.add(id)
  if (typeof input.x === "number" && typeof input.y === "number")
    points.push({ x: input.x, y: input.y })
  return { ids, points }
}

function conflictingClaim(
  st: BoardState,
  b: Board,
  agent: string,
  name: string,
  input: unknown,
): Claim | null {
  const others = liveClaims(st).filter((c) => c.agent !== agent)
  if (others.length === 0) return null
  const { ids, points } = touched(name, input)
  const pageId = typeof b.info.pageId === "string" ? b.info.pageId : undefined
  for (const c of others) {
    if (c.ids.some((id) => ids.has(id))) return c
    if (c.rect && (!c.rect.pageId || !pageId || c.rect.pageId === pageId)) {
      const r = c.rect
      if (
        points.some(
          (p) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h,
        )
      )
        return c
    }
  }
  return null
}

async function handleClaims(request: Request, url: URL): Promise<Response> {
  const rest = url.pathname.slice("/claims".length).replace(/^\//, "")
  if (request.method === "GET" && rest === "") {
    const picked = pickBoard(url.searchParams.get("board"))
    if ("response" in picked) return picked.response
    return json({
      board: picked.board.id,
      claims: liveClaims(stateOf(picked.board)),
    })
  }
  if (request.method === "DELETE" && rest) {
    const id = decodeURIComponent(rest)
    for (const st of states.values()) {
      if (st.claims.delete(id)) return json({ ok: true })
    }
    return json({ ok: false, error: `No claim ${id}.` }, 404)
  }
  if (request.method !== "POST" || rest)
    return json(
      { error: "Use GET /claims?board=, POST /claims or DELETE /claims/<id>." },
      404,
    )
  let body: Json
  try {
    const value = await request.json()
    if (!isObject(value)) throw new Error()
    body = value
  } catch {
    return json(
      {
        ok: false,
        error: "Body must be JSON: {board, agent, ids?, rect?, ttl?, note?}.",
      },
      400,
    )
  }
  const agent =
    typeof body.agent === "string" && body.agent ?
      body.agent
    : request.headers.get("x-agent")
  if (!agent) return json({ ok: false, error: "agent is required." }, 400)
  const ids =
    Array.isArray(body.ids) ?
      body.ids.filter((id): id is string => typeof id === "string")
    : []
  let rect: Claim["rect"] = null
  if (isObject(body.rect)) {
    const r = body.rect
    if (
      ![r.x, r.y, r.w, r.h].every(
        (n) => typeof n === "number" && Number.isFinite(n),
      )
    ) {
      return json({ ok: false, error: "rect needs numeric x, y, w, h." }, 400)
    }
    rect = {
      pageId: typeof r.pageId === "string" ? r.pageId : undefined,
      x: r.x as number,
      y: r.y as number,
      w: r.w as number,
      h: r.h as number,
    }
  }
  if (ids.length === 0 && !rect)
    return json({ ok: false, error: "Claim ids, a rect, or both." }, 400)
  const picked = pickBoard(body.board ?? url.searchParams.get("board"))
  if ("response" in picked) return picked.response
  const st = stateOf(picked.board)
  touchAgent(agent)
  for (const c of liveClaims(st)) {
    if (c.agent === agent) continue
    if (
      c.ids.some((id) => ids.includes(id))
      || (rect && c.rect && rectsOverlap(rect, c.rect))
    ) {
      return json(
        {
          ok: false,
          code: "claimed",
          error: `Claimed by ${c.agent}.`,
          claim: c,
        },
        409,
      )
    }
  }
  const ttl = Math.min(
    MAX_CLAIM_TTL,
    Math.max(1, Number(body.ttl ?? DEFAULT_CLAIM_TTL) || DEFAULT_CLAIM_TTL),
  )
  const now = Date.now()
  const claim: Claim = {
    id: `c${++seq}`,
    board: picked.board.id,
    agent,
    ids,
    rect,
    ttl,
    note: typeof body.note === "string" ? body.note : null,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttl * 1000).toISOString(),
  }
  st.claims.set(claim.id, claim)
  log(
    `${label(picked.board)} ${agent} claimed ${ids.length} id(s)${rect ? " + rect" : ""} for ${ttl}s (${claim.id})`,
  )
  return json({ ok: true, claim })
}

// Pick the board a request is for: by id, then file key, then exact file name
// (case-insensitive), then a unique name substring. With no selector, the only
// connected board.
function pickBoard(
  selector: unknown,
): { board: Board } | { response: Response } {
  const list = [...boards.values()]
  const choices = list.map((b) => summary(b))
  if (list.length === 0) {
    return {
      response: json(
        {
          ok: false,
          error:
            "No board connected. Turn on remote control in the plugin panel.",
          boards: [],
        },
        503,
      ),
    }
  }
  if (selector === undefined || selector === null || selector === "") {
    if (list.length === 1) return { board: list[0] }
    return {
      response: json(
        {
          ok: false,
          error: `${list.length} boards are connected; pass "board" (an id from "boards") to pick one.`,
          boards: choices,
        },
        409,
      ),
    }
  }
  const want = text(selector, JSON.stringify(selector))
  const lower = want.toLowerCase()
  const name = (b: Board) => text(b.info.name, "").toLowerCase()
  const tiers = [
    list.filter((b) => b.id === want),
    list.filter((b) => b.info.boardId === want),
    list.filter((b) => b.info.fileKey === want),
    list.filter((b) => name(b) === lower),
    list.filter((b) => name(b).includes(lower)),
  ]
  for (const matches of tiers) {
    if (matches.length === 1) return { board: matches[0] }
    if (matches.length > 1) {
      return {
        response: json(
          {
            ok: false,
            error: `"${want}" matches ${matches.length} boards; pass a board id.`,
            boards: matches.map((b) => summary(b)),
          },
          409,
        ),
      }
    }
  }
  return {
    response: json(
      {
        ok: false,
        error: `No connected board matches "${want}".`,
        boards: choices,
      },
      404,
    ),
  }
}

// Fetch image URLs for create_image (also inside batch) and pass base64 instead.
async function prefetchImages(name: unknown, input: unknown): Promise<void> {
  if (!isObject(input)) return
  if (name === "batch" && Array.isArray(input.calls)) {
    for (const call of input.calls)
      if (isObject(call)) await prefetchImages(call.name, call.input)
    return
  }
  if (name !== "create_image" || typeof input.url !== "string" || input.base64)
    return
  let res: Response
  try {
    res = await fetch(input.url, { signal: AbortSignal.timeout(20_000) })
  } catch (error) {
    throw new Error(
      `Couldn't fetch ${input.url}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (!res.ok)
    throw new Error(`Fetching ${input.url} failed: HTTP ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.length > MAX_FETCH_BYTES)
    throw new Error(
      `${input.url} is ${bytes.length} bytes; the limit is ${MAX_FETCH_BYTES}.`,
    )
  // eslint-disable-next-line require-atomic-updates -- no shared state: `input` is one tool call's own parsed body.
  input.base64 = Buffer.from(bytes).toString("base64")
  if (!input.name)
    input.name = input.url.split("/").pop()?.split("?")[0] || "Image"
}

// Write every exported image in a result to <data>/figjam/exports/ and replace its base64
// with the file path (unless the caller asked for inline data).
async function persistImages(value: unknown, inline: boolean): Promise<void> {
  if (Array.isArray(value)) {
    for (const item of value) await persistImages(item, inline)
    return
  }
  if (!isObject(value)) return
  if (
    typeof value.base64 === "string"
    && (value.format === "PNG" || value.format === "JPG")
  ) {
    await mkdir(EXPORT_DIR, { recursive: true })
    const stamp = new Date()
      .toISOString()
      .replaceAll(/[-:]/g, "")
      .replace(/\..*$/, "")
      .replace("T", "-")
    const id = text(value.id, "image").replaceAll(/[^\w-]+/g, "-")
    const file = path.join(
      EXPORT_DIR,
      `${stamp}-${id}-${++seq}.${value.format === "JPG" ? "jpg" : "png"}`,
    )
    await Bun.write(file, Buffer.from(value.base64, "base64"))
    // eslint-disable-next-line require-atomic-updates -- no shared state: `value` is part of one tool call's result.
    value.path = file
    if (!inline) delete value.base64
    return
  }
  for (const key of Object.keys(value)) await persistImages(value[key], inline)
}

function listen(hostname: string, port: number) {
  return Bun.serve<SocketData>({
    hostname,
    port,
    async fetch(request, server) {
      const url = new URL(request.url)
      const origin = request.headers.get("origin")

      if (url.pathname === "/plugin") {
        // The plugin iframe's origin is `null`, which any sandboxed frame can
        // also send, so the origin only rules out real web pages. The relay
        // key proves the socket comes from the plugin this bridge's host
        // wrote; the hello's per-panel token (or an approval) comes after.
        if (origin !== null && origin !== "null") {
          log(`refused plugin socket from origin ${origin}`)
          return new Response("forbidden", { status: 403 })
        }
        const relayKey = offeredRelayKey(request)
        if (relayKey === undefined) {
          log("refused plugin socket without this bridge's relay key")
          return new Response("forbidden", { status: 403 })
        }
        // Selecting the offered key is what lets a browser complete the
        // handshake; it only echoes what the panel itself sent.
        return (
            server.upgrade(request, {
              data: {},
              headers: { "Sec-WebSocket-Protocol": relayKey },
            })
          ) ?
            undefined
          : new Response("upgrade failed", { status: 400 })
      }

      // The HTTP API is for CLIs and agents only: no browser, and the token.
      if (origin !== null) {
        debug(`refused HTTP request from origin ${origin}: ${url.pathname}`)
        return json({ error: "Browser requests are not accepted." }, 403)
      }
      const authed = tokenMatches(bearer(request))
      if (url.pathname === "/status" && request.method === "GET" && !authed) {
        return json({
          ok: true,
          version: BRIDGE_VERSION,
          paired: false,
          kind: KIND,
        })
      }
      if (!authed) {
        debug(
          `refused HTTP ${request.method} ${url.pathname}: missing or wrong admin token`,
        )
        return json(
          {
            error: `Unauthorized: send Authorization: Bearer <token> (the bridge admin token: the figjam CLI sends it; it's in ${pairingTokenPath(DATA_DIR)}).`,
          },
          401,
        )
      }

      const isPair =
        url.pathname === "/pair" || url.pathname.startsWith("/pair/")
      // /tool names its agent in the body, so it reports itself below.
      if (!isPair && url.pathname !== "/tool")
        noteAgent(request, server, request.headers.get("x-agent"))

      if (url.pathname === "/chats" || url.pathname.startsWith("/chats/"))
        return handleChats(request, url)
      if (url.pathname === "/pair" || url.pathname.startsWith("/pair/"))
        return handlePair(request, url)

      if (url.pathname === "/status" && request.method === "GET") {
        return json({
          ok: true,
          paired: true,
          connected: boards.size > 0,
          boards: boardSummaries(),
          inFlight: pending.size,
          pairing: { pending: pairRequests.size, clients: clients.length },
          bridge: {
            kind: KIND,
            version: BRIDGE_VERSION,
            port: PORT,
            preferredPort: PREFERRED_PORT,
            exports: EXPORT_DIR,
            chats: chats.path,
          },
        })
      }

      if (url.pathname === "/tools" && request.method === "GET") {
        // Every board runs the same plugin, so without a selector any board's
        // list will do.
        const selector = url.searchParams.get("board")
        const first = boards.values().next().value
        let picked: ReturnType<typeof pickBoard> | undefined
        if (selector) picked = pickBoard(selector)
        else if (first) picked = { board: first }
        if (picked && "response" in picked) return picked.response
        const b = picked?.board
        return json({
          connected: boards.size > 0,
          board: b ? b.id : null,
          plugin: b?.plugin ?? null,
          tools: b?.tools ?? [],
        })
      }

      if (url.pathname === "/changes" && request.method === "GET")
        return handleChanges(url)
      if (url.pathname === "/claims" || url.pathname.startsWith("/claims/"))
        return handleClaims(request, url)

      if (url.pathname === "/tool" && request.method === "POST") {
        let body: {
          name?: unknown
          input?: unknown
          inline?: unknown
          board?: unknown
          agent?: unknown
        }
        try {
          body = (await request.json()) as typeof body
        } catch {
          return json(
            {
              ok: false,
              error: "Body must be JSON: {name, input, board?, agent?}.",
            },
            400,
          )
        }
        if (typeof body.name !== "string")
          return json({ ok: false, error: "name is required." }, 400)
        const name = body.name
        const agent =
          (typeof body.agent === "string" && body.agent)
          || request.headers.get("x-agent")
          || "anonymous"
        touchAgent(agent)
        noteAgent(request, server, agent)
        const picked = pickBoard(body.board ?? url.searchParams.get("board"))
        if ("response" in picked) return picked.response
        const input = body.input ?? {}
        const target = picked.board
        const write = !READ_TOOL.test(name)
        const st = stateOf(target)
        const blocked = () => {
          const running = target.priorToolId ?? target.late.keys().next().value
          if (running)
            return json(
              {
                ok: false,
                code: "busy",
                id: running,
                error: `Board busy: ${running} is still running.`,
              },
              409,
            )
          const claim = conflictingClaim(st, target, agent, name, input)
          if (claim)
            return json(
              {
                ok: false,
                code: "claimed",
                error: `Claimed by ${claim.agent}.`,
                claim,
              },
              409,
            )
        }
        const refused = write && blocked()
        if (refused) return refused

        const id = `r${++seq}`
        const started = Date.now()
        const deadline = performance.now() + timeoutMs
        const { promise, resolve } = Promise.withResolvers<Response>()
        const expire = () => {
          if (pending.get(id)?.sent) {
            target.late.set(id, started)
            // Ask the plugin to stop at its next step. The block on writes
            // holds until its reply arrives, whether it stopped or not.
            if (target.ws.readyState === WebSocket.OPEN)
              target.ws.send(JSON.stringify({ type: "cancel", id }))
          }
          endTool(id)
          resolve(
            json(
              {
                ok: false,
                error: `No answer from board ${target.id} within ${timeoutMs / 1000}s. ${
                  target.silent ?
                    "The panel isn't answering pings either: FigJam may be in the background, the screen locked or the computer asleep. Bring FigJam to the front."
                  : "The panel is still answering pings, so the tool itself is still running."
                }`,
              },
              504,
            ),
          )
        }
        server.timeout(request, 0)
        const timer = setTimeout(expire, timeoutMs)
        beginTool(id, {
          resolve,
          timer,
          name,
          started,
          inline: body.inline === true,
          board: target,
          sent: false,
        })
        const previous = st.writeTail
        // A queued timeout must never let a successor bypass an earlier write.
        if (write) st.writeTail = previous.then(() => promise).then(() => {})
        const dispatch = async () => {
          await prefetchImages(name, input)
          if (write) await previous
          const entry = pending.get(id)
          if (!entry) return
          if (performance.now() >= deadline) {
            clearTimeout(timer)
            expire()
            return
          }
          // Claims and timed-out calls can appear while waiting.
          const late = write && blocked()
          if (late) {
            clearTimeout(timer)
            endTool(id)
            resolve(late)
            return
          }
          target.ws.send(
            JSON.stringify({
              type: "tool",
              id,
              name,
              input,
              actor: `agent:${agent}`,
            }),
          )
          entry.sent = true
        }
        void dispatch().catch((error: unknown) => {
          clearTimeout(timer)
          endTool(id)
          resolve(
            json(
              {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              },
              502,
            ),
          )
        })
        return promise
      }

      return json(
        {
          error:
            "Not found. Use GET /status, GET /tools, POST /tool, GET /changes, /claims, /chats or /pair.",
        },
        404,
      )
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open() {
        log("plugin socket opened; waiting for hello")
      },
      async message(ws: ServerWebSocket<SocketData>, raw) {
        let msg: SocketMessage
        try {
          msg = JSON.parse(String(raw)) as SocketMessage
        } catch {
          return
        }
        if (msg.type === "hello") {
          // A re-hello starts over: drop this socket's board or pending request.
          const had = ws.data.id ? boards.get(ws.data.id) : undefined
          if (had && had.ws === ws) {
            boards.delete(had.id)
            emitDisconnected(had)
            failPending(had, "The board said hello again.")
          }
          ws.data.id = undefined
          const client = await authenticateClient(msg.token)
          if (!client) {
            // Not an error: an unknown or revoked token is just a new request.
            startPairRequest(ws, msg, msg.token ? "unknown-token" : "no-token")
            return
          }
          const own =
            ws.data.pairId ? pairRequests.get(ws.data.pairId) : undefined
          if (own) dropPairRequest(own)
          ws.send(
            JSON.stringify({
              type: "paired",
              version: BRIDGE_VERSION,
              clientId: client.id,
            }),
          )
          admit(ws, msg, client, "token")
          return
        }
        // Pending or unpaired sockets get nothing but pairing messages.
        const b = ws.data.id ? boards.get(ws.data.id) : undefined
        if (!b || b.ws !== ws) return
        if (msg.type === "unpair") {
          // The panel's "Forget": revoke its token and close.
          await forgetClient(b.clientId)
          return
        }
        if (msg.type === "chats") {
          ws.send(
            JSON.stringify({
              type: "chats-reply",
              reqId: msg.reqId,
              ...chatOp(msg),
            }),
          )
          return
        }
        const live = ws.data.id ? boards.get(ws.data.id) : undefined
        if (live && live.ws === ws) live.seen = Date.now()
        if (msg.type === "pong") {
          if (live?.ws === ws && live.probe && live.probe.id === msg.id) {
            live.latencyMs = Date.now() - live.probe.at
            live.probe = null
            live.silent = false
          }
          return
        }
        if (msg.type === "board" && isObject(msg.board)) {
          b.info = msg.board
          log(`${label(b)} now on page ${text(b.info.page, "?")}`)
          return
        }
        if (msg.type === "changes") {
          recordChanges(b, msg)
          return
        }
        if (msg.type === "prior-tool") {
          // A restarted bridge can reuse request IDs. Never match old work
          // against this socket's pending calls or late results.
          b.priorToolId = str(msg.priorToolId)
          return
        }
        if (msg.type === "tool-result" && msg.id) {
          const started = b.late.get(msg.id)
          if (started !== undefined) {
            b.late.delete(msg.id)
            log(
              `${label(b)} late tool-result ${msg.id} after ${Date.now() - started} ms`,
            )
            return
          }
          const entry = pending.get(msg.id)
          if (!entry?.sent || entry.board !== b) return
          endTool(msg.id)
          clearTimeout(entry.timer)
          log(
            `${label(b)} ${msg.ok ? "ok " : "err"} ${entry.name} (${Date.now() - entry.started} ms)`,
          )
          if (msg.ok) {
            try {
              await persistImages(msg.result, entry.inline)
            } catch (error) {
              log(
                `couldn't save export: ${error instanceof Error ? error.message : String(error)}`,
              )
            }
          }
          entry.resolve(
            json(
              msg.ok ?
                { ok: true, board: b.id, result: msg.result }
              : { ok: false, board: b.id, error: msg.error },
            ),
          )
        }
      },
      close(ws: ServerWebSocket<SocketData>) {
        const request =
          ws.data.pairId ? pairRequests.get(ws.data.pairId) : undefined
        if (request && request.ws === ws) {
          dropPairRequest(request)
          log(`pairing request ${request.name} withdrawn (socket closed)`)
        }
        const b = ws.data.id ? boards.get(ws.data.id) : undefined
        if (!b || b.ws !== ws) return
        boards.delete(b.id)
        emitDisconnected(b)
        failPending(b, `Board ${b.id} disconnected.`)
        log(`${label(b)} disconnected · ${boards.size} board(s)`)
      },
    },
  })
}

// Chat storage for the paired panel socket: {type:"chats", op, reqId, ...}
// answers with the same shapes as the HTTP API, plus ok (and error).
function chatOp(msg: Json): Json {
  const boardId =
    typeof msg.boardId === "string" && msg.boardId ? msg.boardId : null
  const id = typeof msg.id === "string" ? msg.id : ""
  try {
    switch (msg.op) {
      case "list": {
        return { ok: true, chats: chats.list(boardId) }
      }
      case "search": {
        return {
          ok: true,
          results: chats.search(
            typeof msg.q === "string" ? msg.q : "",
            boardId,
          ),
        }
      }
      case "get": {
        const chat = chats.get(id)
        return chat ?
            { ok: true, chat }
          : { ok: false, status: 404, error: `No chat ${id}.` }
      }
      case "put": {
        const chat = isObject(msg.chat) ? msg.chat : null
        if (!id || !chat)
          return { ok: false, status: 400, error: "put needs {id, chat}." }
        if (chat.id !== undefined && chat.id !== id)
          return { ok: false, status: 400, error: "chat.id doesn't match id." }
        return { ok: true, chat: chats.upsert(id, chat) }
      }
      case "rename": {
        if (!id || typeof msg.title !== "string")
          return { ok: false, status: 400, error: "rename needs {id, title}." }
        const entry = chats.rename(id, msg.title)
        return entry ?
            { ok: true, chat: entry }
          : { ok: false, status: 404, error: `No chat ${id}.` }
      }
      case "delete": {
        if (!id) return { ok: false, status: 400, error: "delete needs {id}." }
        chats.delete(id)
        return { ok: true }
      }
      default: {
        return {
          ok: false,
          status: 400,
          error: `Unknown chats op ${String(msg.op)}.`,
        }
      }
    }
  } catch (error) {
    if (error instanceof StoreError)
      return { ok: false, status: error.status, error: error.message }
    log(
      `chat store error: ${error instanceof Error ? error.message : String(error)}`,
    )
    return {
      ok: false,
      status: 500,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function handleChats(request: Request, url: URL): Promise<Response> {
  const method = request.method
  const rest = url.pathname.slice("/chats".length).replace(/^\//, "")
  const boardId = url.searchParams.get("boardId") || null
  const body = async (): Promise<Json> => {
    let value: unknown
    try {
      value = await request.json()
    } catch {
      throw new StoreError("Body must be JSON.", 400)
    }
    if (!isObject(value))
      throw new StoreError("Body must be a JSON object.", 400)
    return value
  }
  try {
    if (rest === "" && method === "GET")
      return json({ chats: chats.list(boardId) })
    if (rest === "search" && method === "GET")
      return json({
        results: chats.search(url.searchParams.get("q") ?? "", boardId),
      })
    if (rest === "" || rest.includes("/"))
      return json({ error: "Not found." }, 404)
    const id = decodeURIComponent(rest)
    if (method === "GET") {
      const chat = chats.get(id)
      return chat ? json({ chat }) : json({ error: `No chat ${id}.` }, 404)
    }
    if (method === "PUT") {
      const b = await body()
      const chat = isObject(b.chat) ? b.chat : null
      if (!chat) return json({ error: "Body must be {chat}." }, 400)
      if (chat.id !== undefined && chat.id !== id)
        return json({ error: "chat.id doesn't match the URL." }, 400)
      return json({ chat: chats.upsert(id, chat) })
    }
    if (method === "PATCH") {
      const b = await body()
      if (typeof b.title !== "string")
        return json({ error: "Body must be {title}." }, 400)
      const entry = chats.rename(id, b.title)
      return entry ?
          json({ chat: entry })
        : json({ error: `No chat ${id}.` }, 404)
    }
    if (method === "DELETE") {
      chats.delete(id)
      return json({ ok: true })
    }
    return json({ error: `${method} isn't supported here.` }, 405)
  } catch (error) {
    if (error instanceof StoreError)
      return json({ error: error.message }, error.status)
    log(
      `chat store error: ${error instanceof Error ? error.message : String(error)}`,
    )
    return json(
      { error: error instanceof Error ? error.message : String(error) },
      500,
    )
  }
}

function failPending(b: Board, error: string): void {
  for (const [id, entry] of pending) {
    if (entry.board !== b) continue
    clearTimeout(entry.timer)
    entry.resolve(json({ ok: false, board: b.id, error }, 503))
    endTool(id)
  }
}

/** A pairing or connection transition, as `startBridge`'s `onEvent` receives it. */
export type BridgeEvent =
  | { type: "pair-requested"; name: string; user?: string; board?: string }
  | { type: "paired"; name: string; clientId: string }
  | { type: "pair-denied" | "pair-expired"; name: string }
  | {
      type: "board-disconnected"
      name: string
      board?: string
    }
  /**
   * A panel's socket became a board. `via` says how: "token" is a panel that
   * already held a pairing and reconnected; "approval" is the connection that
   * follows someone approving its request (which was already announced).
   * `board` is the FigJam file's name.
   */
  | {
      type: "board-connected"
      name: string
      board?: string
      via: "token" | "approval"
    }
  /**
   * An HTTP caller (the CLI, a script, Claude Code or Codex) started a
   * session. `process` is what the operating system found behind the socket
   * ("Claude Code", "figjam CLI (Terminal)"), absent when it couldn't be
   * identified; `agent` is the name the caller gave itself, only ever set
   * together with `process` and to be shown as a claim.
   */
  | {
      type: "agent-joined"
      process?: string
      chain?: Array<string>
      agent?: string
    }
  /** A tool call began or ended on a board: its name only, never its input. */
  | { type: "tool-started" | "tool-finished"; name: string; board: string }

export type BoardSummary = ReturnType<typeof summary>
export type PendingPairing = ReturnType<typeof pairView>
export type PairedClientView = ReturnType<typeof pairList>["clients"][number]

/** The outcome of approve/deny: the admin API's JSON body plus its HTTP status. */
/**
 * Who runs this bridge. An `app` bridge belongs to a Maximal profile and is
 * reached through that Maximal; a `standalone` one (`bun run figjam:bridge`)
 * is reached only by an explicit port.
 */
export type BridgeKind = "app" | "standalone"

export type PairResult = Json & { ok: boolean; status: number }

export interface BridgeStatus {
  kind: BridgeKind
  port: number
  /** The port that was asked for (differs from `port` when it was taken). */
  preferredPort: number
  version: string
  /** Connected boards (GET /status). */
  boards: Array<BoardSummary>
  /** Pairing requests waiting for approval (GET /pair). */
  pending: Array<PendingPairing>
  /** Paired panel installs (GET /pair). */
  clients: Array<PairedClientView>
  /** Tool calls through the bridge: counts, times and the latest tool's name. */
  activity: ReturnType<typeof toolActivity>
}

export interface BridgeHandle {
  readonly kind: BridgeKind
  /** The port actually bound: the preferred one, or the next free one above it. */
  readonly port: number
  /** The port that was asked for; differs from `port` when it was taken. */
  readonly preferredPort: number
  /**
   * The key a panel must offer as its WebSocket subprotocol to open /plugin.
   * For the bridge's host to stamp into the Figma plugin it writes; never
   * log it, show it, or send it anywhere else.
   */
  readonly relayKey: string
  /** Closes every socket and the listener, and frees the port. Idempotent. */
  stop: () => Promise<void>
  status: () => BridgeStatus
  /** Approves the named pending request (or the only one pending). */
  approve: (name?: string) => Promise<PairResult>
  /** Denies the named pending request (or the only one pending). */
  deny: (name?: string) => Promise<PairResult>
  /** Revokes a paired client; false when there is no such client. */
  forget: (clientId: string) => Promise<boolean>
}

export interface BridgeOptions {
  /** Ping each panel this often, ms. 0 turns pings off. Default: 15000. */
  pingMs?: number
  /** A ping unanswered this long marks the panel unresponsive. Default: 10000. */
  pingTimeoutMs?: number
  /** Tool deadline including queue time. Default: 120 seconds. */
  timeoutMs?: number
  /**
   * The preferred port: default MAXIMAL_FIGJAM_BRIDGE_PORT, else 4150. When it is
   * taken the bridge walks upward to the next free port (see `portAttempts`)
   * and reports the one it got as `BridgeHandle.port`. 0 picks any free port.
   */
  port?: number
  /** How many consecutive ports to try from `port` (default 64; 1 = no walking). */
  portAttempts?: number
  /** Who runs this bridge (default `standalone`; Maximal's plugin passes `app`). */
  kind?: BridgeKind
  /** Log development detail too. Default: MAXIMAL_FIGJAM_BRIDGE_DEBUG=1. */
  verbose?: boolean
  /** Default 127.0.0.1. */
  hostname?: string
  /** Default: `dataDir()` (data-dir.ts). */
  dataDir?: string
  /**
   * The relay key panels must present (`createRelayKey()`). Default: a fresh
   * one for this start. A host that restarts the bridge passes the same key
   * so panels it already wrote keep reconnecting.
   */
  relayKey?: string
  /** Seconds a pairing request waits for an answer. Default:
   *  MAXIMAL_FIGJAM_PAIR_TTL_S, else 300. */
  pairTtlS?: number
  onEvent?: (event: BridgeEvent) => void
  /** Finds the process behind a loopback caller's port. Default: the real
   *  operating system (`identifyPeer`); tests pass a stand-in. */
  identifyPeer?: (
    peerPort: number,
    bridgePort: number,
  ) => Promise<PeerProcess | undefined>
}

/** How many consecutive ports `startBridge` tries, starting at the preferred one. */
export const DEFAULT_PORT_ATTEMPTS = 64

function isAddressInUse(error: unknown): boolean {
  const code: unknown =
    typeof error === "object" && error !== null ?
      Reflect.get(error, "code")
    : undefined
  if (code === "EADDRINUSE") return true
  return error instanceof Error && /EADDRINUSE|in use/i.test(error.message)
}

/**
 * Listens on `preferred` when it is free, else on the next free port above
 * it. Port 0 means "any free port" and never walks. Only "address in use"
 * moves on; any other failure (permissions, a bad hostname) is thrown as is.
 */
function listenFrom(hostname: string, preferred: number, attempts: number) {
  if (preferred === 0) return listen(hostname, 0)
  const last = Math.min(65_535, preferred + Math.max(1, attempts) - 1)
  let lastError: unknown
  for (let candidate = preferred; candidate <= last; candidate++) {
    try {
      const bound = listen(hostname, candidate)
      if (candidate !== preferred) {
        log(`port ${preferred} is in use; the bridge is using ${candidate}`)
      }
      debug(`bound ${hostname}:${candidate} (preferred ${preferred})`)
      return bound
    } catch (error) {
      if (!isAddressInUse(error)) {
        debug(`could not bind ${hostname}:${candidate}: ${String(error)}`)
        throw error
      }
      debug(`port ${candidate} is in use`)
      lastError = error
    }
  }
  throw new Error(`Ports ${preferred}-${last} are all in use (EADDRINUSE).`, {
    cause: lastError,
  })
}

let running = false

/**
 * Starts the bridge in this process. One bridge per process: its state is
 * module-level, so a second call before `stop()` throws.
 */
export async function startBridge(
  opts: BridgeOptions = {},
): Promise<BridgeHandle> {
  const relayKey = opts.relayKey ?? createRelayKey()
  if (!RELAY_KEY_PATTERN.test(relayKey))
    throw new Error("A FigJam relay key must be 32 bytes of base64url text.")
  if (running) throw new Error("A FigJam bridge is already running here.")
  running = true
  let server: Server<SocketData>
  const preferredPort = Number(
    opts.port ?? process.env.MAXIMAL_FIGJAM_BRIDGE_PORT ?? 4150,
  )
  let chatsOpen = false
  timeoutMs = opts.timeoutMs ?? 120_000
  PREFERRED_PORT = preferredPort
  try {
    KIND = opts.kind ?? "standalone"
    VERBOSE = opts.verbose ?? process.env.MAXIMAL_FIGJAM_BRIDGE_DEBUG === "1"
    PAIR_TTL_S =
      opts.pairTtlS ?? Number(process.env.MAXIMAL_FIGJAM_PAIR_TTL_S ?? 300)
    RELAY_KEY = Buffer.from(relayKey)
    DATA_DIR = opts.dataDir ?? defaultDataDir()
    EXPORT_DIR = path.join(DATA_DIR, "figjam", "exports")
    await mkdir(path.join(DATA_DIR, "figjam"), { recursive: true })
    BRIDGE_STARTED_AT = Date.now()
    emit = opts.onEvent ?? (() => {})
    lookUpPeer =
      opts.identifyPeer
      ?? ((peerPort, bridgePort) =>
        identifyPeer(peerPort, bridgePort, systemDeps()))
    loadPairingToken({ dataDir: DATA_DIR }) // create it on first start
    chats = new ChatStore(path.join(DATA_DIR, "figjam", "chats.sqlite"))
    chatsOpen = true
    clients = await loadClients()
    server = listenFrom(
      opts.hostname ?? "127.0.0.1",
      preferredPort,
      opts.portAttempts ?? DEFAULT_PORT_ATTEMPTS,
    )
  } catch (error) {
    // Don't leave the chat database open when no port could be bound.
    if (chatsOpen) chats.close()
    // eslint-disable-next-line require-atomic-updates -- the flag only guards against a second start; a failed start releases it.
    running = false
    RELAY_KEY = Buffer.alloc(0)
    throw error
  }
  PORT = server.port ?? 0
  const pingMs = opts.pingMs ?? 15_000
  const pingTimeoutMs = opts.pingTimeoutMs ?? 10_000
  const pinger =
    pingMs > 0 ?
      setInterval(() => {
        const now = Date.now()
        for (const b of boards.values()) {
          if (b.probe) {
            if (now - b.probe.at >= pingTimeoutMs && !b.silent) {
              b.silent = true
              log(
                `${label(b)} not answering pings (${Math.round((now - b.probe.at) / 1000)} s): FigJam may be in the background or asleep`,
              )
            }
            continue
          }
          const id = `ping${++seq}`
          b.probe = { id, at: now }
          if (b.ws.readyState === WebSocket.OPEN)
            b.ws.send(JSON.stringify({ type: "ping", id }))
        }
      }, pingMs)
    : undefined
  pinger?.unref()
  log(
    `FigJam bridge v${BRIDGE_VERSION} on http://${server.hostname}:${PORT} (plugin socket: ws://localhost:${PORT}/plugin)`,
  )
  log(`chats: ${chats.path}`)
  log(
    `bridge admin token (HTTP/CLI only): ${pairingTokenPath(DATA_DIR)} · paired panels: ${clientsPath()} (${clients.length})`,
  )
  let stopped = false
  const handle: BridgeHandle = {
    kind: KIND,
    port: PORT,
    preferredPort,
    relayKey,
    async stop() {
      if (stopped) return
      stopped = true
      clearInterval(pinger)
      await server.stop(true)
      RELAY_KEY = Buffer.alloc(0)
      for (const r of pairRequests.values()) clearTimeout(r.timer)
      for (const entry of pending.values()) clearTimeout(entry.timer)
      for (const st of states.values()) for (const wake of st.waiters) wake()
      pairRequests.clear()
      pairHistory.clear()
      pending.clear()
      lastTool = null
      lastToolAt = null
      boards.clear()
      states.clear()
      agentSeen.clear()
      agentSessions.clear()
      peerLookups.clear()
      chats.close()
      emit = () => {}
      running = false
    },
    status: () => ({
      kind: KIND,
      port: PORT,
      preferredPort,
      version: BRIDGE_VERSION,
      boards: boardSummaries(),
      ...pairList(),
      activity: toolActivity(),
    }),
    approve: (name) => pairAction("approve", name),
    deny: (name) => pairAction("deny", name),
    forget: (clientId) => forgetClient(clientId),
  }
  return handle
}
