# maximal

Local proxy that lets Anthropic-API and OpenAI-API clients (Claude Code,
Claude Desktop in Cowork mode, Codex, etc.) talk to GitHub Copilot's
backend, including GitHub Enterprise deployments. It adds a server-side
web-tools agent loop, model-id rewriting for Claude Desktop's picker,
and an Ollama Cloud–backed search/fetch executor.

## What this gives you

Run the proxy locally, point your client at it, and Copilot serves the
model. Claude Code thinks it's talking to `api.anthropic.com`; Codex
thinks it's talking to `api.openai.com`; both are actually hitting GHC.
GHE is supported via `MAXIMAL_GITHUB_ENTERPRISE_URL`.

Server-side web tools (`web_search_20250305`, `web_fetch_20250910`)
that Copilot rejects natively are resolved by an internal agent loop:
the proxy strips the server-side declaration, substitutes a
client-side shim, drives the model through tool round-trips with
Copilot, and synthesizes the Anthropic-shaped result blocks back to
the client. Set `OLLAMA_API_KEY` to enable real search via ollama.com's
hosted endpoints; otherwise search returns `unavailable` and fetch
runs in-process.

## Layout

```
src/                       Proxy source (request handlers, web-tools agent,
                           id rewriter, executors, client-app integrations).
tests/                     bun-test suites.
shell/                     Tauri desktop app (menu-bar shell + settings and
                           dashboard UIs) that runs the proxy as a sidecar.
packages/storybook/        Component sandbox for the shell UI.
site/                      Files mxml.sh serves from this repo (update
                           manifests, apt key, domain); pages live in
                           stuffbucket/maximal-site.
build/                     Packaging inputs (Homebrew formula, Windows
                           installer, Debian packages and apt repository,
                           app icon).
docs/                      Architecture, commands, design system, wire
                           contracts, dev and admin notes.
scripts/                   Build, release, and operator helpers.
LICENSE                    MIT.
THIRD-PARTY-LICENSE        Bundled-dependency license pointer (npm SBOM)
                           and vendored-asset attributions.
```

## Install

### Desktop app (macOS, Windows)

Download the macOS `.dmg` or the Windows installer from
[mxml.sh](https://mxml.sh) or the
[latest release](https://github.com/stuffbucket/maximal/releases/latest).
The app runs the proxy for you and manages sign-in, client apps, and
API keys from its settings window.

### Linux (Debian 13, Ubuntu 24.04, Ubuntu 26.04)

Install the tray app (`maximal-desktop`) or the headless proxy (`maximal`)
with apt from Maximal's signed repository at `https://mxml.sh/apt`, for amd64
and arm64. Setup, updates, the user service and uninstalling are in
[Maximal on Linux](docs/linux.md). Linux packages are available from 0.5.0;
until 0.5.0 ships, testers use `Suites: rc` in place of `Suites: stable`.

### Homebrew (macOS, Apple Silicon)

```sh
brew install stuffbucket/tap/maximal
```

This taps `stuffbucket/tap` automatically and installs the `maximal`
command. Authenticate once, then run it in the foreground:

```sh
maximal auth --verbose                       # one-time device flow
maximal start --account-type enterprise      # listen on :4141
```

Or run it as a login-persistent background service (logs to
`$(brew --prefix)/var/log/maximal.log`):

```sh
brew services start maximal
```

Upgrade later with:

```sh
brew update && brew upgrade maximal
```

> The formula is Apple-Silicon-only — there is no Intel (`darwin-x64`)
> build. On Linux, use [apt](docs/linux.md); elsewhere, run from source
> (below) or download a binary from the
> [latest release](https://github.com/stuffbucket/maximal/releases/latest).

### Work IQ

Work IQ is a built-in plugin (Settings → Integrations → Connectors). See [`docs/workiq.md`](docs/workiq.md).

### Modelfiles

Give a model a name of your own, with its own settings (effort, context
window, system prompt, sampling and more, in Ollama's Modelfile format), by
saving a `<name>.Modelfile` in `<app dir>/models`. See [`docs/modelfiles.md`](docs/modelfiles.md).

## Run

From source (for development), substitute `maximal` with `bun run ./src/main.ts`:

```sh
bun install
bun run ./src/main.ts auth --verbose                       # one-time device flow
bun run ./src/main.ts start --account-type enterprise      # listen on :4141
```

Then point Claude Code at the proxy:

```sh
ANTHROPIC_BASE_URL=http://localhost:4141 \
ANTHROPIC_AUTH_TOKEN=anything \
ANTHROPIC_MODEL=claude-sonnet-4-6-20260301 \
claude
```

## Configuration

Settings can be supplied through five sources. Higher in the list
wins:

| # | Source | Lifetime | Notes |
|---|---|---|---|
| 1 | **CLI flags** | per-invocation | `--port`, `--account-type`, `--verbose`, etc. See `maximal start --help`. |
| 2 | **Environment variables** | shell scope | See [Environment variables](#environment-variables). Bun also auto-loads `.env`. |
| 3 | **Secrets files** | persistent, mode 0600 | `<app dir>/secrets/<provider>` (e.g. `secrets/ollama`). Refused if mode is broader than 0600. |
| 4 | **Config file** | persistent | `<app dir>/config.json`. Schema-validated at boot; bad keys fail with a key path. Unknown keys warn but pass through. |
| 5 | **Built-in defaults** | always | `src/lib/config/config.ts`. |

The app dir is `~/.local/share/maximal` on macOS/Linux and
`%APPDATA%\maximal` on Windows, unless `MAXIMAL_CONFIG_DIR` is set.

### Knob reference

| Knob | CLI | Env | File | Default |
|---|---|---|---|---|
| Listen port | `--port` | — | — | `4141` |
| Listen address | — | `MAXIMAL_HOST` | — | `127.0.0.1` |
| Account type | `--account-type` | — | — | `individual` |
| Verbose logging | `--verbose` | — | — | off |
| Manual approval | `--manual` | — | — | off |
| Rate limit (s) | `--rate-limit` | — | — | unset |
| Ollama API key | — | `OLLAMA_API_KEY` | `secrets/ollama` | unset |
| Anthropic API key | — | `ANTHROPIC_API_KEY` | `secrets/anthropic` | `config.anthropicApiKey` |
| GitHub token | `--github-token` | — | `app/github_token` | from `auth` flow |
| App folder | `--config-dir` | `MAXIMAL_CONFIG_DIR` | — | see above |
| Enterprise URL | `--enterprise-url` | `MAXIMAL_GITHUB_ENTERPRISE_URL` | — | unset |
| OAuth app ID | `--oauth-app` | `MAXIMAL_GITHUB_OAUTH_APP` | — | upstream default |
| Use Messages API | — | — | `useMessagesApi` | `true` |
| Use Apply Patch | — | — | `useFunctionApplyPatch` | `true` |
| Web-search broker model (preferred `/responses` model for `web_search`) | — | — | `smallModel` | `gpt-5-mini` |
| Log retention (days) | — | — | `logRetentionDays` | `7` (`0` = delete on cleanup tick) |

The global flags `--config-dir`, `--enterprise-url` and `--oauth-app` go before
the subcommand and take their value after `=` (`maximal --config-dir=/tmp/m
debug`). Each sets the matching variable for that run and the processes it
starts.

Maximal listens on `127.0.0.1` by default, so only this computer can reach it.
To let other machines use it (a LAN or a container host), set `MAXIMAL_HOST` to
the address to listen on, for example `MAXIMAL_HOST=0.0.0.0 maximal start` for
every interface (`MAXIMAL_HOST=::` for IPv6). Anyone who can reach that address
can use your Copilot access, so expose it only on a network you trust.

Maximal does not read `HOST`: other tools (dev servers, shells) set it for their
own use, and an inherited one must not expose the proxy. If `HOST` is set to
something other than `127.0.0.1` and `MAXIMAL_HOST` is not, Maximal still
listens on `127.0.0.1` and logs one warning, for example
`HOST=0.0.0.0 is no longer read; listening on 127.0.0.1. To listen on 0.0.0.0,
set MAXIMAL_HOST=0.0.0.0 instead.`

### Environment variables

Every variable Maximal owns starts with `MAXIMAL_`. A deprecated name is read
only when its replacement is unset or empty, and Maximal logs one warning per
process naming the replacement; when both are set and differ, the new name wins
and Maximal warns. Maximal passes the new names, never the deprecated ones, to
the processes it starts.

| Variable | Meaning | Deprecated name |
|---|---|---|
| `MAXIMAL_CONFIG_DIR` | Maximal's app folder: `config.json`, GitHub accounts and tokens, `models/`, `logs/`, `secrets/`, the usage database. Same as `--config-dir`. | `COPILOT_API_HOME` (and `--api-home`) |
| `MAXIMAL_GITHUB_ENTERPRISE_URL` | GitHub Enterprise Server host to sign in to and route through. Same as `--enterprise-url`. | `COPILOT_API_ENTERPRISE_URL` |
| `MAXIMAL_GITHUB_OAUTH_APP` | Which OAuth app to sign in with (for example `opencode`); its tokens live in their own subfolder. Same as `--oauth-app`. | `COPILOT_API_OAUTH_APP` |
| `MAXIMAL_HOST` | Address the proxy listens on. Default `127.0.0.1`. | none; `HOST` is ignored with a warning |
| `MAXIMAL_UPDATE_POLICY` | `disabled` turns off update checks, whatever `checkUpdates` says. | — |
| `MAXIMAL_MCP_API_KEY` | API key `maximal mcp stdio` sends to the proxy (see [`docs/commands.md`](docs/commands.md)). | — |
| `MAXIMAL_PLUGIN_BUILTINS_DIR` | Where a packaged build looks first for its built-in plugins. | — |
| `MAXIMAL_UI_DIST` | Development only: the built UI folder to serve instead of `shell/dist/ui`. | — |
| `MAXIMAL_FIGJAM_*` | The FigJam bridge; see [`docs/dev/figjam.md`](docs/dev/figjam.md). | — |

The desktop app sets `MAXIMAL_SHELL_KEY`, `MAXIMAL_INSTANCE_ID`,
`MAXIMAL_INSTANCE_NONCE`, `MAXIMAL_SIDECAR_PARENT_PID` and
`MAXIMAL_SIDECAR_AWAIT_CONTAINMENT` on the proxy it starts, and the proxy sets `MAXIMAL_PLUGIN_RUNNER_*` on its plugin runner. Don't
set these yourself.

`MAXIMAL_CONFIG_DIR` moves only Maximal's own files. It does not isolate the
other apps Maximal configures: turning on an integration, or starting the proxy
with one already on, still edits that app's real files, such as
`~/.claude.json` and `~/.claude/settings.json` for Claude Code and the Codex,
Claude Desktop and pi configs. To move those, use the app's own variable, such
as `CLAUDE_CONFIG_DIR`, `CODEX_HOME` or `PI_CODING_AGENT_DIR`. The shared
Microsoft developer-tools device ID (`~/Library/Application Support/Microsoft/DeveloperTools/deviceid`
on macOS, under `XDG_CACHE_HOME` on Linux) also stays where it is.

Maximal also reads these third-party variables: `ANTHROPIC_API_KEY`,
`OLLAMA_API_KEY`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR`,
`HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY`, and the platform's own (`HOME`,
`XDG_*`, `APPDATA`, `LOCALAPPDATA`).

To inspect what the proxy actually thinks its config is:

```sh
maximal debug                    # human-readable
maximal debug --json             # machine-readable
curl http://localhost:4141/_debug/state | jq    # only when running with --verbose
```

Secrets are masked everywhere — the debug output reports `<env>` /
`<file>` / `<config>` / `<unset>`, never the value.

## Releasing

`docs/release-runbook.md` is the canonical checklist. Merge the generated
release PR, wait for the gated release workflow to publish, then merge the
protected updates-manifest PR. `bun run release:manual` is an emergency local
fallback; Maximal is not published to npm.

## Status

Pre-1.0. Functional end-to-end against GitHub Copilot. The web-tools
agent loop lives in `src/routes/messages/web-tools/`; see
`docs/admin/claude-desktop-mdm.md` for Cowork-side configuration.
