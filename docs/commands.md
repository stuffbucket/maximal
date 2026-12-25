# Commands

The repo root uses Bun, not pnpm: `bun.lock` is the lockfile. Running `pnpm`
here stops before installing anything and lists the Bun commands to use
instead (`.pnpmfile.cjs`).

```sh
bun install          # Install dependencies
bun run dev          # Dev mode with watch
bun run build        # Build to dist/ (native Bun import attributes)
bun run start        # Production start (NODE_ENV=production)

# Lint / type / test
bun run lint         # ESLint with cache (auto-fixes staged files pre-commit; lint-staged.config.js also runs check:fast there)
bun run lint:all     # ESLint on entire project
bun run lint:fast    # oxlint — mechanical pass, ~10ms full repo
bun run typecheck    # tsc type check only (no emit)
bun run casts        # inventory TypeScript assertions by source/target safety
bun run casts:check  # fail on unexplained any→concrete assertions, and on any per-file rise in DOUBLE / AS any / AS never / FROM any / from unknown counts vs casts-baseline.json, and the same ratchet over tests/ vs casts-baseline.tests.json (fetch stubs excluded)
bun run casts:ratchet # lower casts-baseline.json after removing casts (refuses a rise in any category total; moves between files are fine, so review the baseline diff; never edit the file by hand; `bun scripts/find-casts.ts --init --baseline <file>` re-seeds it when categories change, so review that diff)
bun test             # Run all tests (root suite under tests/)
bun test tests/foo.test.ts  # Run a single test file
bun run plugins:typecheck   # tsc in every packages/plugin-* workspace
bun run plugins:test        # bun test in every packages/plugin-* workspace
bun run figjam:typecheck    # tsc in every packages/figjam-* workspace that has one
bun run figjam:test         # bun test in every packages/figjam-* workspace
bun run bench:connectors    # real server + Work IQ against a fake upstream (see "Connectors bench")
bun run test:e2e:plugins    # Work IQ through its whole lifecycle in-process, vs. a golden transcript

# Aggregates
bun run check:fast   # ensure:ui-embed + lint:fast + typecheck + plugins:typecheck + figjam:typecheck + lint:all + casts:check + deps:check + check:tokens (the per-edit inner loop)
bun run check:deep   # check:fast + bun test + plugins:test + figjam:test + knip (end-of-task gate)
bun run deps:check   # dependency-cruiser layer rules; fails on any violation not in .dependency-cruiser-known-violations.json (CI runs it)
bun run deps:baseline # rewrite that list from the current tree: only after removing violations, never to admit a new one
bun run knip         # find unused exports/files
bun run git:tidy     # plan branch cleanup (archive-then-delete); --apply to act

# Mutation testing (manual only — not wired into check:deep)
bun run mutate       # Stryker; configure module under test in stryker.conf.*

# Release tooling
bun run release:manual  # local fallback version commit + tag (bumpp). Primary
                        # release path is release-please: merge the auto-opened
                        # release PR → tag → release.yml builds/publishes assets.

# Tauri app (menu-bar shell wrapping the proxy as a sidecar on :4141)
bun run app:setup    # one-time: install shell deps and force-build the sidecar
bun run app:sidecar  # build the UI + regenerate the embed manifest + rebuild the
                     # standalone proxy into src-tauri/binaries/
                     # (the compile is a no-op when its output is current; override
                     # with --force or MAXIMAL_FORCE_SIDECAR=1 — release pipelines
                     # must set it)
bun run app:dev      # build sidecar (if stale) + tauri dev
                     # Each worktree gets a persisted random app identifier,
                     # that identifier's platform-native Tauri app-data profile,
                     # and an OS-selected loopback port that is persisted for a
                     # stable webview origin. An explicit MAXIMAL_CONFIG_DIR
                     # (or the deprecated COPILOT_API_HOME, with a warning) is
                     # resolved and used instead of the default.
bun run app:ui       # UI-only iteration: `bun run build:ui --watch` — rebuilds the
                     # settings + dashboard bundles into shell/dist on every save.
                     # Run `bun run dev` in another terminal so the sidecar serves
                     # them at :4141/ui/* (reload the window to pick up changes).
bun run app:build    # force-rebuild sidecar + tauri build --bundles app,dmg
bun run app:build:test # build an app bundle with the non-production test identifier,
                       # signed ad hoc (macOS notifications refuse a bundle whose
                       # only signature is the linker's)
bun run app:windows:setup # macOS only: install the scoped cargo-xwin toolchain
bun run app:windows:check # compile-check the Windows Tauri shell from macOS
bun run app:windows:build # stage a Windows VM payload under dist-windows/
```

`bun run start`, `bun run dev` and `maximal start` listen on `127.0.0.1` unless
`MAXIMAL_HOST` is set. To serve other machines, set `MAXIMAL_HOST=0.0.0.0`
(every interface) or `MAXIMAL_HOST=::`; `src/lib/start/listen-host.ts` owns the
default. `HOST` is not read: one set for another tool (a dev server, say) leaves
Maximal on `127.0.0.1` and logs one warning naming the `MAXIMAL_HOST` value to
set instead. Request auth lets every caller through by default, so expose it
only on a trusted network. Every variable is listed in the README's
[Environment variables](../README.md#environment-variables).

Installing a released Maximal on Debian or Ubuntu (apt, the user service,
updates) is covered in [Maximal on Linux](linux.md). The Linux packages are
built by `build/linux/` scripts; to try one locally, compile the binaries for
a `bun-linux-*` target and run, for example:

```sh
build/linux/build-maximal-deb.sh 0.6.0 arm64 <dir-with-binaries> <out-dir>
docker run --rm -v "$PWD:/src:ro" -v "<out-dir>:/debs:ro" \
  -e MAXIMAL_SMOKE_SKIP_DESKTOP=1 debian:13 \
  bash /src/build/linux/smoke-deb.sh 0.6.0 /debs
```

`build-maximal-deb.sh` needs `dpkg-deb`, so run it on Debian/Ubuntu (or in an
`ubuntu:24.04` container).

## Claude Desktop profiles

`maximal app claude-desktop` lists and switches the saved configuration
profiles in Claude Desktop's config library (`Claude-3p/configLibrary/`),
alongside `--enable`, `--disable`, `--force` and `--managed`:

```sh
maximal app claude-desktop --profiles                  # list: * marks the applied profile
maximal app claude-desktop --current-profile           # the profile Claude loads at its next launch
maximal app claude-desktop --select-profile <id>       # make <id> the applied profile
```

`--profiles` and `--current-profile` only read. `--select-profile` rewrites
`_meta.json` with `appliedId` set to `<id>` and changes nothing else: every
other field of the index is kept, no profile file is opened for writing, and
selecting the profile that is already applied writes nothing. It refuses an
id that isn't `[a-f0-9-]{36}` or isn't in the index, a profile file that is
missing, unreadable or a symlink, an unreadable, malformed or symlinked index,
an index that changed while selecting, and an index with `hybridPointer` set
(an admin-console connection Claude applies instead of `appliedId`). The
profile flags can't be combined with `--enable`, `--disable`, `--managed` or
`--force`, and none of them touches Maximal's routing marker.

Claude reads its library at launch, so the output says it: **quit and relaunch
Claude Desktop**. A running Claude keeps its current profile until then, and a
managed (MDM) configuration or admin-console connection still outranks the
library. Maximal can't create or remove profiles: Claude owns their content,
including the keys it seals.

All three also read (never write) the top-level `claude_desktop_config.json`
and report whether `deploymentMode` is `3p`. When it isn't (absent, another
value, or the file isn't readable JSON), the output warns that the applied
profile will not be active on relaunch (or may not be, when the file is
unreadable). `--select-profile` still sets `appliedId` and words its result as
exactly that; it never writes `deploymentMode`, which `--enable` or Claude's own
mode switch owns. Ids and names come from files Claude or a person wrote, so
they are printed with control, format (bidi, zero-width) and line-separator
characters removed and cut to 64 characters.

When Maximal's own routing is on, selecting warns that Maximal re-applies its
profile at start, after an API-key change and when routing is enabled again in
Settings, that selecting another Maximal copy's profile can turn this copy's
routing intent off, and to run `--disable` first to keep the selection. When it
is off and the selected entry is named `maximal`, it warns that the port or key
may be stale or Maximal not running.

The data directory is `~/Library/Application Support/Claude-3p` on macOS,
`%LOCALAPPDATA%\Claude-3p` on Windows and `$XDG_CONFIG_HOME/Claude-3p` (default
`~/.config/Claude-3p`) on Linux, for the current user; a relative
`XDG_CONFIG_HOME` is ignored. A Windows install packaged as MSIX may keep its
data under its package folder instead; Anthropic doesn't document that
location, so it is neither guessed nor detected.

`--managed` writes `maximal-claude-3p.mobileconfig`. `profiles install` no
longer exists on current macOS, so open the file and approve it in System
Settings → Privacy & Security → Profiles, or deploy it through MDM.

## Connect Pi and refresh its model catalog

Use Settings → Integrations → Pi → Connect, or `maximal app pi --enable`,
for a new installation. An existing Maximal provider needs explicit adoption
(`--adopt-existing` in the CLI). Use `--config-dir /absolute/path/to/agent`
for a custom Pi agent directory. Enabled integrations follow successful model
catalog refreshes automatically. `maximal app pi --disable` restores the prior
provider without changing unrelated Pi settings. See [Pi integration](dev/pi-integration.md)
for ownership, discovery, and lifecycle details.

From a source checkout, `bun run pi:sync --account-type enterprise` previews
the signed-in Copilot catalog; add `--write` to replace only
`providers.maximal.models` in Pi's existing `models.json`. Use `individual`
(the default), `business`, or `enterprise` for the account type. This is a
one-shot refresh, not an installed background integration or a sign-in flow.

It preserves the existing API-key helper, provider overrides, and unrelated
providers/settings, and saves a private byte-for-byte backup before an atomic
replacement. JSONC comments are preserved. It honors `PI_CODING_AGENT_DIR`;
`--file /path/to/models.json` selects a different file. Missing providers,
empty catalogs, symlink files, and edited or other-profile managed providers
are refused rather than rewritten. Managed refreshes update the ownership
fingerprint and restoration journal too.

The projection uses native supported transports, context/output limits, image
and reasoning capabilities, and Copilot token prices. Prices are converted
from AI credits per `batch_size` to USD per million tokens using Maximal's
`budget.display.creditUsd` (default $0.01 per credit); different long-context
rates become Pi pricing tiers. Missing/incomplete pricing is left unknown;
explicitly published zero rates are marked `cost.known: true` so an updated Pi
selector can distinguish them from placeholder zeroes. Reopen `/model` after
syncing (restart older Pi versions if needed).

## pnpm lockfiles and the package feed

`packages/storybook` has its own pnpm
lockfile. The package feed serves tarballs from `ms-feed-N` hosts that rotate,
and a lockfile that records one fails a later `--frozen-lockfile` install. Each
package's `.pnpmfile.cjs` drops those URLs as pnpm writes the lockfile (pnpm
rebuilds them from the registry), and CI checks the committed files. To repair a
lockfile that has them anyway:

```sh
bun scripts/strip-lockfile-hosts.ts          # drop recorded shard hosts
bun scripts/strip-lockfile-hosts.ts --check  # what CI runs
```

Editing a package's `.pnpmfile.cjs` changes its lockfile's `pnpmfileChecksum`:
run `pnpm install` in that package and commit the lockfile with it.

## Connectors bench

Run the whole Connectors experience — Settings → Integrations → Connectors and
the `/mcp/workiq` endpoint — with the real Work IQ connector but no Microsoft
account, tenant or network:

```sh
bun run build:ui                                # once, for the Settings page
bun run bench:connectors                        # serve until Ctrl-C
bun run bench:connectors --drive                # scripted MCP session, pass/fail table, exit 1 on failure
bun run bench:connectors --entitlement=partial  # tenant allows only the read-only tools
bun run bench:connectors --entitlement=none     # account not enabled: the admin error state
bun run bench:connectors --port=4242 --verbose
```

It starts a fake Work IQ MCP server (the connector kit's fake, seeded with the
Work IQ fixture: 14 tools, read-only 6 / write-delete 5 / other 3, canned fake
answers) and the real Maximal server (`runServer`) composing the Work IQ
connector pointed at it, with a sign-in that completes instantly as
bench@contoso.com. Everything runs in a throwaway user environment (HOME, app
data, Claude config) that is deleted on exit, so nothing touches your real
setup. It prints the Settings URL, the MCP endpoint and an API key (for
attribution; "Block unknown connections" stays off so the page works in a
browser) and a ready-to-paste `claude mcp add` line.

`--drive` accepts the terms and signs in through the Settings API, checks the
tool groups, lists tools over MCP, blocks a tool (the client gets
`tools/list_changed`, the tool disappears, a call is refused), unblocks it,
calls an allowed tool, injects a policy-denied (HTTP 403) call that must come
back as an `isError` result while the connector stays ready, and prints a
pass/fail table. `tests/bench-connectors.test.ts` runs the same drive
in-process under `bun test`.

## MCP stdio adapter

`maximal mcp stdio --url http://127.0.0.1:<port>/mcp` manually bridges an
MCP client's stdio transport to Maximal's aggregate Streamable HTTP endpoint.
The adapter is part of the packaged `maximal` executable; it uses the official
MCP SDK transports and needs no `npx`, `bunx`, or separate executable.
Set `MAXIMAL_MCP_API_KEY` in the child process environment when the endpoint
requires an app identity. The URL must be the exact plain-HTTP aggregate
`/mcp` path on loopback; connector-specific paths, redirects, credentials in
the URL, query strings, and fragments are rejected. Claude Desktop's automatic
projection uses its direct HTTP `managedMcpServers` array instead.

Work IQ is a built-in plugin (Settings → Integrations → Connectors; see
[`workiq.md`](workiq.md)).

## Fast UI iteration

For HTML/CSS/TS changes under `shell/ui/` or `shell/src/`, **do not** run
`app:dev` — the sidecar binary is a 66 MB Bun compile (~30–90s). Instead run
the proxy from source (it serves the UI from `shell/dist` on disk) and a
watch-build:

```sh
# Terminal A — proxy from source with file watch, bound to :4141.
bun run dev -- start --port 4141

# Terminal B — rebuild the UI bundles on every save.
bun run app:ui
# Open http://localhost:4141/ui/settings/, /ui/dashboard/, /ui/sessions/,
# or /ui/rules/ (/ui/budget/ still redirects there)
# Reload the window after a save to pick up changes.
```

`shell/src/main.ts`'s `safeInvoke()` already swallows Tauri-only `invoke()`
calls when running in a plain browser, so the "Open Logs" and "Open Config" buttons
no-op gracefully — everything else works.

## Storybook (UI catalog)

Every Settings, Dashboard, Sessions and Rules piece in every state, without a running proxy.
It's an isolated package (`packages/storybook`, its own pnpm lockfile):

```sh
bun run storybook:install   # once, or after packages/storybook/pnpm-lock.yaml changes
bun run storybook           # dev server on :6006 (or the next free port); rebuilds and refreshes stories on save
bun run storybook:build     # static build → packages/storybook/storybook-static
bun run storybook:assets    # tagged SVG/WebP assets, light + dark → dist/storybook-assets
bun run storybook:check     # fixtures vs. API schemas + stories vs. component props
```

CI runs `storybook:check` on every push and PR. Run it locally after changing a
UI component's props or a `settings-types` schema; it fails on
a story whose props no longer match the component, and on a fixture that no
longer matches the wire contract.

It shares its mock backend and fixtures with `bun run ui:harness`
(`scripts/ui-harness-api.ts`, `scripts/ui-harness-fixtures.ts`; the Rules window's
rules, spend and activity come from a small working budget service in
`scripts/ui-harness-budget.ts`, so adding, editing and deleting a rule behave like
the real routes and push `budget.changed`). Use the harness
to click through the whole app against one scenario, and Storybook to see
each piece in each state side by side. Details: `packages/storybook/README.md`.

## Browser tests (Playwright)

`tests/e2e/*.spec.ts` drive the built UI in Chromium against the harness, for
what happy-dom can't see: layout, hit targets, timing. They are not part of
`bun test` (bunfig.toml ignores `tests/e2e/`) or CI; `bun run test:e2e` runs
them all.

```sh
bunx playwright install chromium               # once
bun run ui:harness -- --port 4747              # terminal A (builds the UI first)
bun run test:e2e                               # terminal B; UI_HARNESS_URL for another port
```

Screenshots the specs take land in `test-results/` (gitignored) for you to
look at; nothing is compared against a baseline.
