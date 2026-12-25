# FigJam agent

The FigJam agent puts an agent panel inside FigJam. The panel talks to Maximal
for model calls and acts on the board through the Figma Plugin API. An optional
local bridge lets a coding agent on the same computer (Claude Code, scripts)
read and change the board through the same tools.

## Packages

| Package | What it holds |
|---|---|
| `packages/figjam-plugin` | The Figma plugin: the sandbox (`src/sandbox/`), the panel (`src/panel/`), and `scripts/build.ts`, which writes an importable plugin folder. |
| `packages/figjam-bridge` | The bridge (`src/server.ts`, HTTP and WebSocket, preferred port 4150, walking upward when it is taken; `src/bridge.ts` is its CLI entry), the chat store (`src/chats-store.ts`, SQLite with FTS5) and the `figjam` CLI (`src/cli.ts`, which goes through Maximal by default: see "How the CLI reaches the bridge"). |
| `packages/plugin-figjam` | The built-in Maximal plugin (an `extension`, off by default) that runs the bridge in-process, writes the Figma development plugin and approves panels from Integrations. |

The plugin still ships as `code.js`, `ui.html` and `manifest.json`. The host
embeds all inputs as text so a compiled Maximal needs no source tree. The build
stamps `PLUGIN_VERSION` from `packages/figjam-plugin/package.json`.

- `scripts/sandbox-sources.ts` orders the classic scripts. Register each tool
  beside its schema. Keep registration order stable: it is the panel's tool list.
  Use sandbox-compatible syntax (see `src/sandbox/startup.js`).
- `src/panel/index.html` is the frame. `scripts/panel.ts` inlines the CSS and
  orders the panel scripts for both Storybook and Maximal. Add new files to the
  host's static imports in `scripts/panel-sources.ts` too.
- Keep private helpers and mutable state in the owning closure. Shared primitives
  such as sandbox geometry and panel state stay in their runtime's common scope.
  Register listeners after their dependencies and keep panel initialization last.

## Use it from Maximal

1. Open Settings → Integrations, open **FigJam** and switch it on. It's off by
   default because it opens a local port (preferred 4150, changeable in its
   settings; the next free port is used when it's taken).
2. Click **Set up the Figma plugin**. Maximal builds the development plugin
   into `<app dir>/plugins/figjam/figma-plugin/` and shows its `manifest.json` as
   **Plugin file to import**, with **Copy path** and (in the app) **Show in
   Finder** / **Show in File Explorer** / **Show in file manager**. The folder
   is hidden on every OS, so Figma's file picker can't browse to it. The raw
   path sits under **For developers**. The status marks the fact `path: true`
   (`PluginStatus.facts`), which is what makes Settings offer those buttons;
   it never carries the relay key. See "One plugin per Maximal profile" below for what the
   plugin is called. On start, Maximal compares `manifest.json`, `code.js` and `ui.html` byte
   for byte with what a build would write (Maximal's port, the relay key and
   the profile it was given included), and rebuilds when any differs or is
   missing, even if the version and port are unchanged. The bridge's own port
   is not one of those inputs (see "How the panel reaches the bridge"), so a
   bridge that moves ports never touches the folder. Other files in the folder are left alone.
   **Rebuild the Figma plugin** does it on demand. A rebuild writes all three
   files (owner-only) to temp names, then renames them into place. Each rename
   is atomic, but the three together
   are not: if a rename throws, the files already renamed are restored from
   their previous contents (or removed if they did not exist), so the folder
   is left as it was. A crash or power loss between renames can still leave a
   mix of old and new files; the next start finds the folder stale and
   rebuilds it. The relay key belongs to the Maximal profile and survives
   restarts and plugin reloads (see Who can connect), so an open panel
   reconnects on its own after Maximal restarts. After a new Maximal build,
   run the plugin again so Figma loads the rewritten files.
3. The status lists the steps for the OS Maximal runs on (`importSteps` in
   `packages/plugin-figjam/src/status.ts`). Copy the path, then in the Figma
   desktop app choose **Plugins → Development → Import plugin from
   manifest…** and paste it into the file dialog: macOS ⌘⇧G, ⌘V, Return, then
   Open; Windows click the **File name** box, Ctrl+V, Enter; Linux Ctrl+L,
   Ctrl+V, Enter. On Linux the status also says Figma has no official desktop
   app, and the unofficial figma-linux app can import from a manifest. Run the plugin the status
   names under **Figma plugin** (**Maximal Agent (dev)**, with a profile id
   after "dev" in a development profile) on a FigJam board and tick **Let Claude Code drive this board** in its
   Settings.
4. Maximal raises a notification, "A FigJam panel wants to connect" ("“grumpy-lynx”
   on board “Roadmap” is asking to connect to Maximal."); clicking it opens
   FigJam's page in Integrations with the request's dialog. The page also shows
   a notice with **Review request**. That opens one dialog, "Let the FigJam panel
   "grumpy-lynx" connect?", that names the panel, the board, its file key and
   the Figma profile the panel reported, and says approving lets that panel
   read and change the board. **Approve** pairs it; **Deny** refuses it for
   good (use it for a request you didn't expect or from the wrong profile);
   **Not now**, Escape or a click on the backdrop leave it waiting (it expires
   after five minutes). Focus starts on Not now. With several waiting, the next
   opens after each answer. The status also shows the port, the connected
   boards and who's waiting, each with the board name, file key and Figma user
   the panel reported. The notice code is `figjam-pair-requested` (params
   `name` and `board`), worded in every locale (`native-notice-figjam-pair-requested-*`);
   its target is `connectors/figjam?open=request`. The dialog is the generic `status.attention.requests` (see
   Architecture → Attention), so its wording comes from
   `packages/plugin-figjam/src/status.ts`.

   The same request can be answered from the tray, without opening Settings.
   While a panel waits, the status carries `attention` (summary: `A FigJam panel
   ("name") on board "board" wants to connect`, `actions`: Approve and Deny for
   the tray, `requests`: the dialog's question), so the tray icon
   turns to its attention state and the menu (macOS menu bar, Windows
   notification-area right-click) starts with `FigJam: Approve "name"` and
   `FigJam: Deny "name"`. They disappear once the request is answered or
   expires. The status's own actions don't repeat Approve and Deny. The action
   ids are stable per panel name (`approve-<name>-<hash>`,
   the name reduced to `a-z0-9-` plus a short hash of the exact name), so a
   menu item that has gone stale still targets the right panel.

   A request nobody answers expires after five minutes, and the panel sends
   it once more by itself. When that one expires too (no new request from the
   panel within five seconds), Maximal raises `figjam-pair-expired` (param
   `name`): "FigJam panel “grumpy-lynx” wasn’t approved in time", saying to
   choose **Ask again** in the panel's Settings; a click opens FigJam's page.

### Who joined

Maximal also says when something joins the bridge. A routine join is an
informational notice (`level: informational`) and a click opens FigJam's page.
Nothing in it holds a token, a relay key, a path or board content.

| Code | When | Params |
|---|---|---|
| `figjam-panel-joined` | A panel that already holds a pairing reconnects with its token ("“zesty-penguin” joined from FigJam file “Roadmap Q1”"). The connection that follows an approval says nothing: `figjam-pair-requested` already announced it. | `name` (the panel), `board?` (the FigJam file's name) |
| `figjam-agent-joined` | The first call of an agent session over the HTTP API (the `figjam` CLI, scripts, Claude Code, Codex), naming the process the OS found behind the socket. | `process`, `agent?` |
| `figjam-agent-unidentified` | Same, when the OS lookup found nothing. | none |

The bridge emits `board-connected` with `via: "token" | "approval"` and
`agent-joined` (`process?`, `chain?`, `agent?`); the plugin turns them into
notices (`#notifyPanelJoined`, `#notifyAgentJoined` in `controller.ts`).

- **Verified process, claimed name.** `src/peer.ts` finds the process that owns
  the caller's loopback socket (`server.requestIP` gives the port): macOS
  `lsof` + `ps`; Linux `/proc/net/tcp{,6}` inode, `/proc/<pid>/fd`, `stat` and
  `cmdline`; Windows `netstat -ano` + PowerShell `Win32_Process`. It walks up the
  parents: a `claude` or `codex` ancestor names the session "Claude Code" or
  "Codex"; the `figjam` CLI is "figjam CLI" plus its terminal ("figjam CLI
  (Terminal)"); anything else is its executable's name. What the agent calls
  itself (`agent` in the body, `X-Agent`) is carried only beside a verified
  process, is dropped when it is `cli`, `anonymous` or the process's own name,
  and is never shown on its own. A caller the lookup can't identify raises
  `figjam-agent-unidentified` with no name. All OS calls go through `PeerDeps`,
  so `test/peer.test.ts` answers them with canned output for each OS.
- **Sessions.** One per verified process (`sessionKey`: the agent ancestor's pid,
  else the terminal's, else the parent's; unidentified callers group by their
  claimed name). A session ends after 30 minutes without a call; its next call
  raises the event again. Calls on the pairing routes and unauthenticated calls
  don't count. The lookup runs beside the call, never in front of it, is cached
  per peer port for 10 seconds and is limited to four at once.
- **Rate limits.** The bridge raises one event per session. The plugin also
  announces a given panel name or agent process at most once every 10
  minutes (`JOIN_NOTICE_COOLDOWN_MS`), so a reconnect loop or an agent that
  starts a fresh session per call stays one notification, and `notifyUser` adds
  its usual per-key cooldown.
- **Building on it.** Joins that need approval (token-less agents) would be
  actionable notices of their own; they can reuse `agent-joined`'s process
  identity and session key, which is why both are in the event.

If the preferred port is taken (for example by `bun run figjam:bridge`), the
bridge uses the next free port above it and the status shows both (**Internal port** and
**Preferred port (in use)**). The Figma plugin doesn't change: the panel
reaches the bridge through Maximal, which follows the bridge to its new port.
The port is internal: the panel, the `figjam` CLI and any other local tool
reach the app's bridge through Maximal, so none of them needs it (the status
lists it as **Internal port**, and **Profile** and **Bridge** say which
Maximal profile's app bridge this is). Only when 64 ports in a row are taken
is the status an error that names the port, with **Try again**. When that happens as the plugin starts (or the
bridge fails to start for another reason), Maximal raises
`figjam-bridge-failed`, "FigJam connection didn’t start"; a click opens
FigJam's page with the error and **Try again**. A failed **Try again** says so
on the page only. The plugin is
`packages/plugin-figjam`; it's a thin shell over `startBridge` and the
figjam-plugin build (see Embedding). It declares the bridge as the exclusive
resource `figjam-bridge:<port>`: `apply` registers actions and status without
opening the listener, `prepare` only checks that the transition is still live,
and `commit` tries to bind after the parent lease is held. During initial
activation, a bind failure retains that logical reservation and the operable
error/Retry surface; handoff and recovery commits rethrow bind failures because
they must prove readiness. `revoke` waits until sockets and the listener are
closed and the port is free, and `resume` binds the previous generation again
after a rejected handoff. A generation replacement therefore
prepares B, revokes A, then commits B; a pre-durable failure revokes B before A
resumes. The parent keeps the lease through child termination and authoritative reap; a
serving generation is then revived and rebound under that retained lease. It
releases the lease only after acknowledged revoke or final settled shutdown
when no revival is intended. The port the Figma plugin calls Maximal on is not
a setting: the plugin asks the host
(`ctx.host.maximalPort()`), which answers with the port Maximal is actually
serving on, and the folder is rebuilt when that changes. An old `maximalPort`
value in a saved config is ignored.

## How the panel reaches the bridge

The panel connects through Maximal's own HTTP origin and nothing else, so the
Figma manifest names only Maximal and never goes stale when the bridge's port
changes: a bridge that walks to another port, restarts or is replaced by a new
plugin generation never rebuilds the plugin. Everything below is served by the
parent Maximal process (the bridge itself runs in the FigJam plugin's
generation child process and listens on a loopback port of its own, which is
internal to the panel's path).

| Route | Does |
|---|---|
| `GET /figjam/bridge.json` | JSON metadata: `{ service: "maximal-figjam-bridge", schema: 1, available, reason?, profile: { kind, id }, maximal: { version }, bridge: { kind: "app" }, panel: { path } }`. `available: false` comes with a `503` and a `reason` (`disabled`, `starting`, `error`, `unavailable`). It carries no bridge port, no URL to the bridge, no token, no key and no path on disk. |
| `GET /figjam/plugin` | WebSocket upgrade (`ws://localhost:<maximal port>/figjam/plugin`). The panel offers its relay key as the WebSocket subprotocol, which the server selects and echoes. `src/lib/figjam/relay.ts` then opens the bridge's own `/plugin` socket, offering the bridge the same key, and copies frames both ways, passing the bridge's close codes through (pairing denied, expired, unpaired). It never reads a frame, so the pairing token and tool calls stay between the panel and the bridge. Pre-open and socket backpressure are bounded at 64 MiB; overflow closes both peers instead of dropping frames. |
| `ANY /figjam/api/<path>` | The bridge's HTTP API for the `figjam` CLI and other local tools (`src/routes/figjam/api.ts`): `status`, `tool`, `tools`, `changes`, `claims`, `pair` and `chats` only, forwarded to the bridge of the Maximal profile that serves the request. The caller's `Authorization` header goes on untouched, so the bridge's admin token still authorizes every call (the route adds no weaker check). A remote caller gets a plain 404 and any request with an `Origin` header is refused. While the profile's bridge isn't serving (`disabled`, `starting`, `error`, `unavailable`, or it stopped answering) the answer is `503` with code `FIGJAM_BRIDGE_UNAVAILABLE`, and nothing is sent anywhere else. `GET status` answers the bridge's status plus `route: { via: "maximal", profile: { kind, id } }`; the bridge's `bridge.kind` is `app`. The bridge's port is in no request, answer or error. |


### How the CLI reaches the bridge

The `figjam` CLI and every other local caller use one route: Maximal's
`/figjam/api`, on the Maximal that answers on `--maximal-port` (default
`$MAXIMAL_PORT`, else 4141). That Maximal is the selected profile, and its
bridge is the only one the call can reach, so a standalone bridge that took
4150 first can't be mistaken for it. The CLI sends the admin token from the
data directory it runs with (`MAXIMAL_CONFIG_DIR`), so a CLI pointed at one
profile's data and another profile's port is refused by the bridge.

A standalone bridge (`bun run figjam:bridge`) is reached only on purpose:
`--port <n>` (or `MAXIMAL_FIGJAM_BRIDGE_PORT`) goes straight to it, and the
CLI's `status` then adds `route: { via: "direct", port }` to the bridge's
`bridge.kind: "standalone"`. Giving both `--port` and `--maximal-port` is an
error. There is no fallback in either direction: if Maximal doesn't answer, or
its bridge is unavailable, the command exits 1 and says which route it used.

### The relay key at each hop

One key, the profile's relay key (see "Who can connect"), is checked
at every hop and never replaced by a weaker check:

1. **Panel to Maximal.** `bridge.json` answers a loopback caller only (anyone
   else gets a plain 404). A request without `Origin`, as local CLI
   diagnostics send, may read the discovery document (it holds nothing
   secret). An opaque browser request (`Origin: null`) must present the key in
   `x-maximal-figjam-relay-key`; `Origin: null` alone is not trusted because
   any sandboxed opaque-origin frame can send it. Other browser origins are
   refused. The socket is stricter: `/figjam/plugin` **always** needs the key
   as its subprotocol, whatever the `Origin`, so a local process can't use the
   relay to reach the bridge (a missing, wrong, truncated or padded key is
   refused before any upgrade; the comparison is constant-time). The routes
   read the key from `MAXIMAL_FIGJAM_RELAY_KEY` on every request; with none,
   nothing opens.
2. **Maximal to the bridge.** The relay offers the bridge the same key as its
   subprotocol (the parent's own copy, only after the panel proved it holds it).
   The bridge's enforcement is exactly #677's: it refuses a `/plugin` upgrade
   without the key (403) before any socket or pairing request exists, relayed
   or not.
3. **Panel to bridge, after the socket opens.** Pairing is unchanged: the
   `hello` and its approval or token pass through the relay untouched.

The key is never in the manifest, a URL, a response or a log. The routes need
no normal API key (a WebSocket can't send one), like `/mcp`.

The panel asks `bridge.json` first (so "FigJam is switched off", "this plugin
was built for another profile", "Maximal doesn't know this plugin's key" (the
key file was deleted or couldn't be kept: run the plugin again) and "this Maximal is
too old" are said instead of timing out), then opens the socket on the origin
it is configured for. The panel's Maximal address defaults to the port stamped
into the build and has to be one the manifest allows. A panel without a key
(an unkeyed `figjam:build`) asks nothing and opens nothing.

A standalone bridge (`bun run figjam:bridge`) isn't reachable through Maximal's routes.
To drive a panel from one, the plugin it writes is built with
`--bridge-port <port>`: the manifest then also allows `ws://localhost:<port>`
and the panel connects there directly, offering that bridge's key.

### Is Maximal's own port stable?

It decides the one origin in the manifest, so a change there does force a
rebuild (the next start finds the folder stale and rewrites it; run the plugin
again). In practice:

- **Production** always uses 4141 (the shell sets it; if the port is taken the
  sidecar refuses to start rather than move).
- **`bun run app:dev`** asks the OS for a port once, persists it in that
  worktree's profile and reuses it on every launch. It changes only when the
  persisted port can't be bound at launch (another program took it), in which
  case the shell drops it and picks a new one.
- **`maximal start`** uses 4141 unless `--port` says otherwise (`--port 0`
  picks a different port every run).

## One plugin per Maximal profile

Figma keys a development plugin's saved data (`clientStorage`: panel settings,
the Maximal address, the bridge pairing token, the Figma access token) by the
`id` in its manifest. Every `bun run app:dev` worktree is its own Maximal
profile, with its own data directory, its own persisted Maximal port and its
own bridge pairings, so profiles must not share a plugin id.

- The plugin learns its profile from `MAXIMAL_INSTANCE_ID`, the app identifier
  the shell sets (the plugin runner inherits it): production
  (`co.stuffbucket.maximal`), a development profile
  (`co.stuffbucket.maximal.dev.maximal-<12 hex>`, the worktree's persisted id),
  or neither (`bun run dev`, tests: "local"). `packages/plugin-figjam/src/profile.ts`
  owns that.
- A development profile builds `maximal-figjam-agent-dev-<id>`, named
  **Maximal Agent (dev <first 8 of the id>)**. Production and local runs keep
  the shared `maximal-figjam-agent-dev` / **Maximal Agent (dev)**. The status's
  **Figma plugin** line shows the name.
- The folder doesn't move: it's `<app dir>/plugins/figjam/figma-plugin/` in
  that profile's own data directory, so one **Import plugin from manifest…**
  per profile stays valid across restarts and rebuilds. A changed profile id
  rewrites the same folder (the profile is part of the manifest, so the
  byte-for-byte check sees it).

## Diagnostics and logs

Development profiles (`development` and `local`) log the detail below;
production logs only warnings and errors plus what the bridge has always
printed, and sends the rest to the debug level. Nothing logged contains a
token, a pairing code, a relay key, a credential or a board's content.

- The bridge: which port it bound and which were taken; with `verbose` (or
  `MAXIMAL_FIGJAM_BRIDGE_DEBUG=1`) also refused browser callers, missing or wrong admin
  tokens, and a `hello` carrying a token this bridge doesn't know (the panel was
  paired with another profile's bridge, or its pairing was forgotten).
- The plugin: bind and port moves, why the Figma folder is stale and when it was
  rebuilt, pairing requests, approvals, denials, expiries and connections by
  panel name.
- Maximal's routes: discovery requests, a panel built for another profile or
  another Maximal port (a manifest mismatch), refused origins and keys, an
  unavailable bridge, relay upgrades and the bridge's close codes.
- The panel: in a development build the Figma console (**Plugins →
  Development → Open console**) says why discovery failed, which socket it
  tried, a manifest that doesn't allow the origin, a wrong profile, an unknown
  pairing token and every close code. A release build stays silent.

## Build and run the plugin (developers)

```sh
bun run figjam:build                  # → packages/figjam-plugin/dist/dev
bun run figjam:build -- --release     # → dist/release, named "Maximal Agent"
bun run figjam:build -- --watch       # rebuild when src/ changes
bun run figjam:build -- --profile <id>   # a profile-specific plugin id and name
bun run figjam:build -- --out <dir> --maximal-port 4141
bun run figjam:build -- --bridge-port 4150  # also allow a standalone bridge
```

In the Figma desktop app: **Plugins → Development → Import plugin from
manifest…**, choose `dist/dev/manifest.json`, then run **Plugins → Development
→ Maximal Agent (dev)** on a FigJam board. Figma reads the files from that
folder each time the plugin starts, so a rebuild takes effect on the next run.
Development plugins run only in the desktop app, for the person who imported
them.

A plugin built by `figjam:build` carries no relay key, so its panel works with
Maximal for models but can't ask for the bridge or connect to it (its Settings
say so). To drive a board
from a coding agent, use the plugin the bridge's host writes: Maximal's (see
above), or the one `bun run figjam:bridge` writes (see The bridge).

The manifest is FigJam-only (`editorType: ["figjam"]`), uses
`documentAccess: "dynamic-page"`, and sets `enablePrivatePluginApi` so the
sandbox can read `figma.fileKey`. Network access is limited to Figma's REST
API (`https://api.figma.com`, for comments) through `allowedDomains`, and to
Maximal (`http://localhost:4141` and `ws://localhost:4141`, the one origin the
panel talks to) through `devAllowedDomains`. A build adds a bridge socket only
with `--bridge-port` (a standalone bridge). Change the Maximal port with
`--maximal-port`. The build stamps the Maximal port, the bridge port (0 when
Maximal relays the bridge), the relay key when the bridge's host builds it, the
profile and a dev flag into the panel's `PANEL_BUILD` line, so the panel's
model calls, discovery request, bridge socket and the address in its status
text always match the manifest allowlist. A Maximal address saved by an older panel (the
old `4141` default) follows the build's port.

In `scripts/build.ts`, `resolveBuildOptions` fills in the defaults and checks
the options (a release build drops the relay key; a malformed key is refused),
and `renderPlugin` turns the result into all three files: the manifest from
`pluginManifest` (which can't see the key; its id and name come from
`pluginIdentity`, which a development `profile` changes), the panel stamp from
`panelBuild`,
and `code.js`.
`buildPlugin` writes what `renderPlugin` returns, and `inspectPlugin` compares
a folder with it, so a new build option is added to `BuildOptions`, given its
default in `resolveBuildOptions`, and, if the panel needs it, added to
`PanelBuild` and `panelBuild`. Maximal's FigJam plugin passes the same
options (`#buildOptions()` in `packages/plugin-figjam/src/controller.ts`) to
both.

## Comments

The Plugin API can't see comments, so the sandbox calls Figma's REST API with
a personal access token. In the panel: **⋯ → Settings → Figma access token**.
The link beside the field opens Figma's account settings, where tokens are
created under Security → Personal access tokens. Grant `file_comments:read`,
`file_comments:write` and `file_content:read`.

The token is stored with `figma.clientStorage` on this computer. The panel
sees only whether a token is saved and its last four characters. Tool results,
errors, chats and bridge messages never include it. `run_code` can read
`figma.clientStorage`, which is one reason it's off unless the user turns on
**Allow run_code**.

With a token saved, the agent has three tools:

| Tool | Does |
|---|---|
| `get_comments` | Threads on this file, with author, text, the node a comment is pinned to, and reactions. Open threads only unless `includeResolved`. |
| `add_comment` | A new comment, a reply (`replyTo`), or a comment pinned to a node (`nodeId`). |
| `react_to_comment` | Adds an emoji reaction. |

Figma's REST API can't resolve comments, and there are no delete tools.

## The bridge

For ordinary development use `bun run app:dev` and set up FigJam in that
profile’s Settings → Integrations. To work on the bridge by itself, explicitly
start `bun run figjam:bridge` in a foreground terminal. It's then reachable
only by the CLI and agents, and by the panel of the plugin it writes (see "How
the panel reaches the bridge"). Running both is fine: whichever starts second
walks upward from 4150 to a free port. The CLI goes through Maximal unless you
pass the standalone bridge's port with `--port` (the terminal prints it), so
the two never get mixed up. `startBridge` allows one bridge per process.

```sh
bun run figjam:bridge                 # serves :4150 (MAXIMAL_FIGJAM_BRIDGE_PORT overrides)
bun run figjam -- status              # through Maximal: this profile's app bridge
bun run figjam -- approve <name>      # approve a panel that asked to connect
bun run figjam -- tools               # tool schemas, as the plugin reports them
bun run figjam -- get_board '{}' --board <name>
bun run figjam -- status --port 4150  # the standalone bridge, by its port
```

The terminal prints the standalone PID, owner (parent PID), port and manifest
path. **Ctrl+C in that terminal** stops only this bridge, even with open boards.
Close your panels first to avoid interrupting calls. The bridge also stops after
30 minutes without connected boards or pending approvals. If the parent exits
or the terminal hangs up, it stops at the next check (every two seconds) with
no boards or pending approvals. A connected board keeps it alive even when
nobody is making calls. These limits do not apply to the app.

Import `packages/figjam-plugin/dist/standalone/<port>/manifest.json` from the
printed path. A restart changes the key: run the plugin again, or import the
new manifest if the port changed. To switch back, import the app profile’s
manifest instead. `figjam:build` and watch builds still use `dist/dev` and
cannot overwrite this panel by default. If you set `MAXIMAL_FIGJAM_PLUGIN_OUT`,
choose a directory dedicated to that bridge.

### Who can connect

1. **Relay key.** Each bridge has a relay key: 32 random bytes. Maximal's
   belongs to the profile: it is kept at `<data dir>/figjam/relay-key`
   (mode 0600, beside `pairing-token`), created on first start and reused
   after, so a restart keeps it and an open panel's automatic retries
   succeed. A missing or malformed file is rewritten; if the file can be
   neither read nor written, that process uses a key of its own and logs a
   warning (open panels then need the plugin run again after a restart).
   Delete the file and restart Maximal to rotate the key. Maximal loads it as
   the first step of `runServer`, before any plugin generation spawns, and
   sets it in its own environment as `MAXIMAL_FIGJAM_RELAY_KEY`, replacing
   any inherited value. Plugin generations inherit it from there, so a Retry,
   a FigJam settings change, or an unrelated plugin inventory or settings
   reload (each starts a new generation) keeps it too. A plugin generation
   started without that parent (tests, another host) makes a key of its own.
   `figjam:bridge` makes one per run. The key lives in that file; in memory;
   in Maximal's own process environment, which every process
   Maximal starts inherits (plugin generations, and also anything else it
   launches, such as clients and MCP servers, all running as the same user);
   and in the `ui.html` the host writes (mode
   0600; never the manifest, a log, the status or the HTTP API). It guards
   against web pages, not other processes of the same user, which could read
   that `ui.html` anyway. The panel
   offers it as its WebSocket subprotocol to Maximal's relay, which offers it
   on to the bridge (see "The relay key at each hop"), and the bridge refuses
   an upgrade to `/plugin` without it (403) before any socket or pairing
   request exists. The Figma
   plugin iframe's origin is the opaque `null`, which any sandboxed frame on
   any web page can also send, so the origin check only rules out ordinary
   web pages. Anyone who can read the key file could already read the
   plugin folder's `ui.html`, which holds the same key.
2. **Approval.** Behind the key, a panel connects only when its user ticks
   **Let Claude Code drive this board** in the panel's Settings. Each panel instance has a name such as
`grumpy-lynx`, shown in the plugin's title bar. The first time it connects,
the bridge holds the request until someone approves that name (in Maximal's
Integrations page, or with `figjam approve <name>` from the CLI), or denies it. An approved panel gets a token of its
own and reconnects without asking again (it still needs the relay key: the
token doesn't stand in for it). Requests expire after five minutes
(`MAXIMAL_FIGJAM_PAIR_TTL_S`).

HTTP callers (the CLI, scripts) authenticate with the admin token. Browser
origins are refused.

Files live under Maximal's data directory, `<data>/figjam/`:

| File | Holds |
|---|---|
| `chats.sqlite` | Chats per board, searchable (FTS5) |
| `clients.json` | Approved panels (token hashes only, mode 0600). Embedded and standalone bridge processes coordinate updates with a short-lived cross-process lock and atomic rename, so approve, forget and `lastSeen` changes cannot overwrite one another. |
| `pairing-token` | The admin token for HTTP callers (mode 0600) |
| `exports/` | Images written by `export_png` |

`<data>` is Maximal's app folder, resolved as the core resolves it:
`MAXIMAL_CONFIG_DIR` when set; otherwise `%APPDATA%\maximal` on Windows, or
`~/.local/share/maximal`. `XDG_DATA_HOME` is ignored.

### Environment variables

The bridge and its CLI read these:

| Variable | Read by |
|---|---|
| `MAXIMAL_CONFIG_DIR` | `dataDir()`: everything under `<data>` |
| `MAXIMAL_FIGJAM_BRIDGE_PORT` | bridge (preferred port); CLI: a standalone bridge's port, reached directly (unset: through Maximal) |
| `MAXIMAL_PORT` | CLI: the port of the Maximal to go through (default 4141) |
| `MAXIMAL_FIGJAM_BOARD` | CLI default for `--board` |
| `MAXIMAL_FIGJAM_AGENT` | CLI default for `--agent` (`cli`) |
| `MAXIMAL_FIGJAM_BRIDGE_DEBUG` | bridge: `1` turns on development logging |
| `MAXIMAL_FIGJAM_PAIR_TTL_S` | bridge: seconds a pairing request waits (300) |
| `MAXIMAL_FIGJAM_PLUGIN_OUT` | `figjam:bridge`: where it writes the development plugin |

The CLI's `--port`, `--maximal-port`, `--board` and `--agent` flags beat the environment.
Maximal sets `MAXIMAL_FIGJAM_RELAY_KEY` (see "Who can connect").

### Embedding

`startBridge` (`@stuffbucket/maximal-figjam-bridge/server`) runs the same
bridge in-process; Maximal's FigJam plugin and `bun run figjam:bridge` are
both thin wrappers around it.

```ts
const bridge = await startBridge({
  port: 0, // preferred: default MAXIMAL_FIGJAM_BRIDGE_PORT, else 4150; 0 picks any free port
  timeoutMs: 120_000, // tool deadline in ms, including queue time
  portAttempts: 64, // ports tried upward from `port` when it's taken (1 = never walk)
  verbose: false, // development logging (default: MAXIMAL_FIGJAM_BRIDGE_DEBUG=1)
  hostname: "127.0.0.1",
  kind: "standalone", // "app" when a Maximal profile owns it (Maximal's plugin passes this)
  dataDir, // default: the data directory described below
  relayKey, // default: createRelayKey(), new for this start
  pairTtlS: 300, // seconds a pairing request waits (default: MAXIMAL_FIGJAM_PAIR_TTL_S, else 300)
  onEvent: (e) => { /* BridgeEvent */ },
})
bridge.port // the port actually bound
bridge.preferredPort // the one asked for; differs when it was taken
bridge.relayKey // stamp into the plugin you write (buildPlugin({ relayKey })); never log it
bridge.kind // "app" (reached through its Maximal) or "standalone" (default; reached by port)
bridge.status() // { kind, port, preferredPort, version, boards, pending, clients, activity }
await bridge.approve("grumpy-lynx") // name optional when one request is pending
await bridge.deny("grumpy-lynx")
bridge.forget(clientId)
await bridge.stop() // closes sockets and the listener, frees the port
```

`approve` and `deny` return the admin API's JSON body plus `status` (the HTTP
status it would carry), so a miss reads `{ ok: false, status: 404, error }`.
`BridgeEvent` is one of `pair-requested` (`name`, `user?`, `board?`), `paired`
(`name`, `clientId`), `pair-denied`, `pair-expired`, `board-connected`
(`name`, `board?`, `via`), `board-disconnected` (`name`, `board?`) and
`agent-joined` (see Who joined; `startBridge`'s `identifyPeer` option replaces
the OS lookup in tests), plus `tool-started` and
`tool-finished` (the tool's name and times only, never its input; they feed
`status().activity`, which the plugin passes on as `PluginStatus.activity` for
the Sessions view). State is module-level, so one bridge
per process: a second `startBridge` before `stop()` throws.

The bridge counts queued writes in `inFlight`. A timeout (504) on a tool
already sent to the plugin sends the panel `{type: "cancel", id}`; the panel
passes it to the sandbox, which stops a `batch` before its next step and
skips a call still waiting for the page lock (`cancelled`). A tool in the
middle of one Figma API call, or `run_code`, can't be interrupted, so the
cancel is best effort. Until its late reply arrives,
writes to that board return 409 `busy` with the outstanding call ID. Reads
can still run. On reconnect, the panel reports the oldest unfinished call
from earlier sockets in `hello.priorToolId`. It updates that ID with
`prior-tool` messages until none remain (`null`), without replaying results.
A new plugin run starts with no outstanding calls. Older panels that omit
this field lose the block on disconnect. The plugin limits waits for the
page lock to 20 seconds; a waiter that times out never runs, and an active
tool keeps its page until it finishes.

The bridge pings each panel every 15 seconds (`pingMs`, 0 turns it off) and
marks it unresponsive when a pong is more than 10 seconds late
(`pingTimeoutMs`). `status` boards carry `lastSeenAt`, `pingLatencyMs` and
`responsive`. A 504 says whether the panel still answers pings (the tool is
still running) or not (FigJam in the background, screen locked or asleep).
The bridge doesn't fail fast on an unresponsive panel: the 2026-12-15
measurement found no background throttling.

`create_image` reads the image's natural size only when `width` or `height`
is missing, and gives up on a hung `getSizeAsync` after 5 seconds (it uses
400x300). It refuses PNG, JPEG and GIF bytes larger than 4096 px on a side
(`image_too_large`) before `figma.createImage` sees them.

## Tests

```sh
bun run figjam:test        # CI runs this in unit-tests
bun run figjam:typecheck   # CI runs this in quality; check:fast includes it
```

- `figjam-plugin` builds into a temp folder, checks the manifest, the
  version stamp and the panel's build line (the relay key only in `ui.html`,
  files owner-only, never in a release build) and the header's Maximal mark
  (one labelled, self-contained SVG whose "m" is byte-for-byte the outlined
  "m" of `shell/maximal-wordmark.svg`, colored by the panel's brand tokens),
  then runs the stub tests in `test/sandbox/*.mjs` under Node.
  Each stub loads the built `code.js` in a `vm` context with a fake `figma`
  global. `panel-ports.mjs` does the same for the built `ui.html` with fake
  browser globals and checks, for default and non-default Maximal ports and
  for a standalone bridge's port, that Maximal calls, the discovery request,
  the socket and the status text use the stamped ports and agree with the
  manifest (Maximal's origin only, plus a standalone bridge's socket only when
  the build names one), that a keyed panel offers exactly its stamped key (the
  socket's subprotocol, and one discovery header, never the URL, the status or
  the console), that an unkeyed one sends no discovery request, opens no
  socket and says why, and that discovery answers for another profile, an
  unknown key (403) or a switched-off FigJam stop the panel with a reason. They need Node rather than Bun, because Bun's `vm` doesn't keep a
  context's top-level `var` bindings in sync with the context object.
- `plugin-figjam` runs the plugin conformance suite, then the real bridge on a
  spare port with a temporary data directory: a fake panel holding the relay
  key from the plugin it built asks to pair, and
  the test checks the `figjam-pair-requested` notice, the Approve/Deny status
  actions and the `attention` that carries them (with action ids that stay
  the same for the same panel name), that approving pairs the panel and that
  it reconnects with its token without a new request, that a forged
  `Origin: null` socket without the key raises nothing, that the
  host's Maximal port (and only that origin, with no bridge port) reaches the
  built manifest's `devAllowedDomains`, that a bridge port that moves leaves the
  plugin files byte-identical and untouched (even after a deliberate rebuild), the
  stale-folder rebuild (changed content with the same version and port, a
  missing file, a panel stamped with another Maximal port, and another relay key),
  the port walk (a taken port moves the bridge and the status says so) and its
  no-free-port error, the attention
  `requests` dialog (naming the panel, board, file and Figma profile, with the
  same ids as the tray's actions and no Approve/Deny among the status's own
  actions), the profile-specific plugin id and name, development and
  production logging, join notices (a token reconnect, a reconnect loop, a
  verified, a default-named and an unidentified agent), tool activity in the status (`activity.test.ts`,
  `profile.test.ts`) and that stopping the plugin frees the port. `relay-key.test.ts` runs two plugin generations as separate
  processes (what a plugin inventory or settings reload does) and checks they
  stamp the parent's key and leave the imported plugin unchanged, and that
  without the parent's key each would make its own. It runs with
  `bun run plugins:test`.
- `figjam-bridge`'s `routing.test.ts` drives fake panels through the bridge for
  board selection (several boards, by id, file key or name, and a renamed
  board), the late-answer log, the `/changes` feed (paging and the 5,000
  cap) and the 64 MiB socket limit.
- `figjam-bridge` starts a bridge on a spare port with a temporary data
  directory and drives pairing the way the panel and the CLI do, both as a
  subprocess (the CLI path, reading the key from the plugin it wrote) and
  in-process through `startBridge`, including the preferred-port walk,
  tool-activity counters (`activity.test.ts`), join events and agent sessions
  (`joins.test.ts`), process identification per OS (`peer.test.ts`) and concurrent processes
  approving, forgetting and updating the same `clients.json` including
  stale-lock recovery (`clients-concurrency.test.ts`), and forged `Origin: null` sockets
  with no, wrong, truncated or padded keys, a web origin with the right key,
  token reconnects, and restarts with the same and a new key.
- `tests/figjam-api-route.test.ts` covers `/figjam/api`: the app bridge answers
  (naming its profile and `app` kind) while a standalone listener on another
  port gets nothing, the bridge's admin token still authorizes (none or a wrong
  one is 401), a restarted bridge on a new port is followed, two profiles reach
  only their own bridge and a write goes only to the selected one, an
  unavailable app is a 503 that sends nothing elsewhere, and only the API paths
  are reachable (never `/plugin`, remote callers or browser origins). One test
  runs the real `figjam` CLI against a real standalone bridge process and an
  app bridge: the default reaches the app's, `--port` the standalone one, and
  a stopped app is an error. `figjam-bridge`'s `cli-port.test.ts` pins the CLI's
  route choice (Maximal by default, direct only with `--port`, both refused,
  no fallback).
- `tests/figjam-route.test.ts` (the root suite, `bun test`) covers Maximal's
  `/figjam/*` routes: the availability read from the plugin's status, the
  discovery JSON (and that it holds no port, path or key), loopback and origin
  checks, and the relay key at each hop. A forged `Origin: null` socket, no
  `Origin` at all, and a wrong, truncated or padded key are all refused before
  anything reaches the bridge; a stand-in bridge that enforces its relay key as
  #677's does shows the relay offers it exactly that key; and a real bridge
  pairs a panel through the relay while a keyless socket can't create a pairing
  request. It also pins that the routes' and the plugin's names for the key, the
  status port fact and the profile agree, and the relay's flow control.
