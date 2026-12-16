# Testing Strategy — maximal

**Status:** Living document, prepared for external review.
**Last updated:** 2026-10-16.
**Audience:** professional software-testing reviewers, plus contributors who
need one place that describes how this project verifies itself.

This document consolidates the project's testing process: what we test, how,
with what tooling, where the gates are, what we deliberately *don't* do, and
the known weaknesses we want a review to pressure-test. It describes the system
**as it actually is today**, and flags aspirational items explicitly as such.

For the terse in-repo pointers this expands on, see
[`docs/architecture.md` → *Testing gotchas*](../architecture.md) and the
project root [`AGENTS.md`](../../AGENTS.md).

---

## How to read & maintain this document

This document separates **durable policy** from **volatile inventory** so a
rename in the codebase can't silently make it wrong — and so keeping it true
costs human judgment only where judgment is actually required:

- **Policy & rationale** — the disposition rule (§6), the leak hazards (§5),
  which gates exist and why (§9) — is the stable core. It survives any
  file/function rename untouched.
- **Anchors** — command names (`bun run …`), config files (`eslint.config.js`,
  `bunfig.toml`, `stryker.conf.json`, `.bun-version`) and ADRs — are named
  directly. Renaming one *is* a policy change, so a doc edit is expected then.
- **Inventory** — concrete `src/…` paths, function names, example test files —
  is never hand-maintained as prose. Counts come from the `bun test` summary;
  every path, `bun run` script, and relative markdown link this document names
  is checked by `tests/docs-reference-parity.test.ts`, which fails the build the
  moment one stops existing. Drift surfaces as a red test in CI, not as a stale
  line an external reviewer finds first.

**So the contract is:** a pure rename never requires *rethinking* this document —
at most it re-points a reference the parity test already flagged for you. And the
verification status is unambiguous — if CI is green, every path, script, and
config anchor this document names is currently true.

---

## 1. What this project is (context for the test strategy)

`maximal` is a local HTTP proxy that presents an Anthropic-compatible API
(`/v1/messages`, `/chat/completions`, `/responses`, `/models`, `/embeddings`,
`/images`, `/decisions`, `/systemone`)
and brokers requests to GitHub Copilot's backend (Bedrock-hosted Claude and
GPT models), translating protocols, rewriting payloads, and managing auth. It
ships as:

- a **CLI / standalone binary** (the proxy itself), and
- a **Tauri 2 menu-bar app** (`shell/`) that wraps the proxy as a sidecar and
  serves embedded settings/dashboard UIs.

The testing implications that shape everything below:

- **The proxy is a translation boundary.** Most defects are wrong
  *transformations* of a request/response payload, not crashes. Correctness is
  about the exact shape and field values sent upstream and returned
  downstream. This is why contract/translation tests dominate and why we care
  about mutation testing (a payload can be subtly wrong while every line is
  "covered").
- **Upstream behavior is partly undocumented.** Copilot's endpoint semantics
  (which models support `/responses`, how `thinking.display` surfaces reasoning,
  which sampling params are rejected) are established empirically and can drift.
  Tests pin *our* behavior; they cannot pin the live upstream. See §7.
- **Auth touches real user credentials on disk.** Tests must never read or
  write the developer's real `~/.local/share/maximal` state. This is enforced
  globally (see §4).

---

## 2. Test taxonomy

We do not maintain a formal test-pyramid ratio. In practice the suite
(100+ test files under `tests/`; exact file/assertion counts live in the CI
test-run summary rather than being hand-maintained here)
breaks down into these layers:

| Layer | What it covers | Example files |
|---|---|---|
| **Pure-logic / unit** | Deterministic transforms, parsers, matchers, config resolution | `find-endpoint-model.test.ts`, `copilot-error-parser.test.ts`, `messages-preprocess.test.ts`, `anthropic-id-rewrite.test.ts` |
| **Contract** | The shape of a wire payload or a public response matches a published schema — or a single source of truth still agrees with its mirrors | `auth-status-contract.test.ts`, `config-schema.test.ts`, diagnostics schema round-trip in `settings-api-diagnostics.test.ts`, `i18n-catalog-parity.test.ts` |
| **Route / handler (in-process)** | A Hono route, exercised via `server.request(...)` / `app.fetch(...)` — no network, no listening port | `*-route.test.ts`, `*-handler.test.ts`, `debug-route.test.ts` |
| **Behavioral / lifecycle** | Stateful subsystems (auth controller, recovery, rate limit) across event sequences | `auth-controller-lifecycle.test.ts`, `auth-recovery.test.ts`, `copilot-rate-limit.test.ts` |
| **Plugin conformance** | Every plugin package runs `runPluginConformance` (`@stuffbucket/maximal-plugin-host/testing`): manifest/config shape, enable, reload, disable and shutdown leave nothing behind, settings migration and isolation | `packages/plugin-host/test/testing.test.ts`, `packages/plugin-workiq/test/conformance.test.ts` |
| **End-to-end, in-process** | A plugin through its whole lifecycle in the real app, every boundary recorded and compared with a golden transcript (below) | `e2e-plugin-lifecycle.test.ts`, `bench-connectors.test.ts` |
| **Mutation (manual, targeted)** | Whether tests *would fail* if the logic were wrong — see §6 | run on demand via `bun run mutate` |

`tests/i18n-catalog-parity.test.ts` is a contract test of the second kind: it
guards catalog ↔ Rust-mirror ↔ JS-term drift, pinning `shell/src/i18n/en.json`
as the single source of truth for OS-conditional terminology (see
[`i18n.md`](i18n.md)). The Rust tray side hand-mirrors the `app-container`
noun via `cfg!(target_os)` instead of an ICU runtime, and this test fails if
that mirror or the catalog spelling drifts.

**Plugin lifecycle e2e.** `tests/e2e-plugin-lifecycle.test.ts` (also
`bun run test:e2e:plugins`; part of plain `bun test`) runs the Work IQ
connector in the real app (`server` on a loopback port + `startPlugins({ gateway })`,
the connectors-bench seam; `runServer` itself exits the process on shutdown,
so the bench covers it) with a host built by the lifecycle harness, the fake
Work IQ upstream and a fake sign-in with a token cache. Claude Code is a
fake `claude` first on PATH (`tests/helpers/fake-claude-cli.ts`, found by
Maximal's own install detection) and a temp `CLAUDE_CONFIG_DIR`. It walks
boot (an older Maximal's `config.json` value and Claude Code `workiq` entry
migrated) → enable → terms → sign-in → Claude Code routing on → Work IQ sent
to Claude Code (`maximal-workiq`, the user's own servers untouched) → the
user's own `workiq` taking precedence (Settings' `standalone`) and then
removed → tools mirrored over a client connected with exactly the URL and
headers of Maximal's entry (compared field by field with the fixture) → Settings detail →
block/unblock → calls (exact upstream request and downstream result,
progress + elicitation, a throttled result retried, a policy 403) → config
PATCH (rejected, then a reload) → sign-out → disable (the Claude Code entry
removed) → shutdown, asserting
invariants at each step and that the fake bearer/refresh tokens never reach
MCP clients, Settings, SSE or the logs. Each step's exchanges — plugin
transcript, Settings API, last `plugins.changed` frame (views as deltas),
downstream MCP messages, upstream requests, storage names, settings.json,
config.json and Claude Code's `mcpServers` — are normalised and compared with
`tests/__snapshots__/e2e-plugin-lifecycle.test.ts.snap`, so any change in
what crosses a boundary shows up in review. What races by nature is kept
out of the ordered sequences (list_changed and progress notifications, the
upstream event-stream GET, parallel DELETEs, PATCH fields set in the
background). Update it with `bun test tests/e2e-plugin-lifecycle.test.ts --update-snapshots`
and review the diff.

**Not present today** (gaps, see §8):
- No end-to-end test against a real (or recorded) Copilot backend.
- No browser/visual regression test for the shell UIs. There is a **UI
  harness** (`bun run ui:harness`) that renders the settings/dashboard UIs with
  fixtures for manual inspection and screenshotting, but it is a developer tool,
  not an automated assertion.
- No formal coverage-percentage tracking (see §6 for why, and the caveat).
- No load/performance/soak testing.

---

## 3. Tooling

| Concern | Tool | Notes |
|---|---|---|
| Test runner | **`bun test`** | Native Bun runner. Fast; no Jest/Vitest layer. |
| Type checking | **`tsc`** (`bun run typecheck`) | `strict` TypeScript. Treated as a first-class gate, not advisory. |
| Lint (fast) | **oxlint** (`bun run lint:fast`) | Rust-based, runs first as a cheap filter. |
| Lint (authoritative) | **ESLint** (`bun run lint:all` = `eslint --cache .`) | Full-tree. This is what CI runs and is the source of truth. Both `lint` and `lint:all` use `--cache`; the difference is **scope** — the pre-commit `lint` only sees *staged* files, and CI runs on a fresh checkout with no cache, so a violation outside your staged set surfaces only under `lint:all`/CI. See §5. |
| Mutation testing | **StrykerJS** (`bun run mutate`) | Manual, narrow-scope. `testRunner: "command"`. See §6. |
| Dead-code / unused deps | **knip** (`bun run knip`) | Part of `check:deep`. |
| Secret scanning | **trufflehog** + `scripts/secret-scan.sh` | Runs pre-commit (lint-staged) and in CI. |
| Design-token lint | `scripts/check-design-tokens.ts` | Guards the design system; UI work only. |

**Runtime pin:** Bun is pinned via `.bun-version` (currently `1.4.3`) and the
`bun-version:` input of every workflow (`.github/actions/setup-bun` defaults to
`latest`, so callers pass the pin). These **move together** — a mismatch is a policy violation (see `AGENTS.md` and
`docs/bun-version-policy.md`). Rationale: the test runner *is* the runtime, so a
Bun version delta can change test outcomes.

---

## 4. Test isolation & safety

The global preload registered in `bunfig.toml` (`tests/test-setup.ts`) creates a
unique temporary user sandbox before importing any application module. It
unconditionally redirects inherited host paths through the standard variables
used across supported platforms:

- POSIX home: `HOME`
- Windows home and app data: `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`,
  `APPDATA`, `LOCALAPPDATA`
- XDG data: `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`,
  `XDG_STATE_HOME`
- application state: `MAXIMAL_CONFIG_DIR`, `CLAUDE_CONFIG_DIR` (the preload
  also removes the deprecated `COPILOT_API_*` names)
- tool-manager state: `MISE_CONFIG_DIR`, `MISE_DATA_DIR`, `MISE_CACHE_DIR`,
  `MISE_STATE_DIR`
- temporary files: `TMPDIR`, `TMP`, `TEMP`

Every value is created beneath the same sandbox root. The preload fails closed
if any configured path escapes it. Bun caches `os.homedir()` before preloads
run, so the test helper also makes that test-process accessor return the
sandboxed home; child processes receive the same contained environment through
`sandboxEnv()`. This protects credentials, client configuration, shell files,
and platform app data instead of isolating only Maximal's token directory.
Inherited production paths are deliberately overwritten, not respected.

This sandbox is **defense in depth**, not permission for destructive code to
rely on ambient state. Filesystem-changing functions must still accept explicit
path or home-directory injection, and their tests must pass fixture paths. The
desktop app and `maximal uninstall` do not edit shell profiles or PATH
registries. Package managers and platform installers own CLI exposure and its
removal.

The preload also provides three suite-wide safeguards:

1. The gitignored `src/generated/ui-embed.ts` stub is force-created (empty)
   before any module imports it, so a fresh `git worktree` does not fail
   server-boot tests with an opaque missing-module error. Forcing it empty keeps
   a stray local UI build from changing route-test behavior.
2. `consola.level` is reset to Info (3) before every test because some tests
   raise verbosity and otherwise leak debug output into later tests.
3. The outermost `afterEach(() => mock.restore())` restores every `spyOn` spy
   after each test. It does **not** undo `mock.module`; that remains a per-file
   responsibility (§5.1).

**Shared fixtures/helpers** live in `tests/helpers/` (`fake-executor.ts`,
`auth-flow-utils.ts`, `auth-status.ts`). Preference order for test doubles:
**injectable function options > `mock.module`** — for a hazard reason spelled
out in §5.

---

## 5. Known hazards (hard-won, must-read for contributors)

These are documented in `docs/architecture.md` → *Testing gotchas* and expanded
here because they are the failure modes most likely to bite a reviewer or a new
contributor.

### 5.1 `mock.module` persists forward across files in a run — now lint-enforced
Bun does **not** reset module mocks between test files, and CI orders files
differently than local. An unrestored mock leaks its stub into a *sibling* file
that then reads stale state — passing locally but failing in CI (or vice versa).
This bit the project **four times** (culminating in a long #229 debugging loop).
**Mitigations, in order of strength:**
- **Lint rule (enforced).** `mockModuleLeakGuard` (`eslint.config.js`, scoped to
  `tests/**`) errors on the fire-and-forget forms — `void mock.module(...)` and
  a bare `mock.module(...)` expression statement — and, through
  `local/mock-module-snapshot`, on a `mock.module` factory that reads a live
  module namespace (`const real = await import(m)` or `import * as real`).
  `mock.module` patches that namespace in place, so a restore built from it
  puts the stub back; snapshot with `{ ...(await import(m)) }` instead.
- **Awaited is *not* automatically safe.** `await mock.module(...)` passes the
  rule, but an awaited `afterAll` *restore* does **not** reliably land before the
  next file's static imports on CI — so a mock of a *shared* module still leaks.
  The rule catches the common footgun, not this one.
- **Durable fix: don't mock a shared module across files.** Prefer the **real**
  module — the preload redirects the complete user environment (§4), so
  config/settings round-trips are already isolated — or **injectable function
  options**. Only
  stub a module with no env/injection seam, keep the wrapper behaviorally
  identical (`...actual` / forward `...rest`), and prove with a sequential-import
  repro that it can't break a later file.

The authoritative rule is `docs/architecture.md` → *Testing gotchas*: the lint
rule bans only the fire-and-forget forms; an awaited install + awaited
`afterAll` restore satisfies the linter but is **not** safe for a shared module.
For any shared module, use the real module or injectable options; when a stub
is unavoidable, keep the wrapper behaviorally identical (forward `...rest`,
preserve return shape).

### 5.2 Spies leak too
`spyOn` has the same cross-file hazard as `mock.module`: a spy left unrestored
permanently patches the real method for every later file in the Bun worker — a
CI-order-dependent flake whose failure surfaces in a *different* file than the
one that leaked it. **Mitigations:**
- **Global net (defense-in-depth).** The preload's outermost
  `afterEach(() => mock.restore())` (§4) restores every spy after each test, so a
  forgotten restore can't leak forward. Note `mock.restore()` undoes `spyOn`
  spies **only** — it does *not* undo `mock.module` (§5.1).
- **Still restore your own spies per-file.** The net is a backstop, not a
  license: keep `spy.mockRestore()` in the test's own `afterEach`/`afterAll`
  (e.g. `tests/uninstall.test.ts`) so intent is local and the leak window is
  zero even within a file.

### 5.3 Green tests can still test nothing
A passing assertion does not prove the branch it claims to cover was exercised.
Mutation testing has caught classification tests whose fixture hit a *different*
code path that happened to return the same value. **Mitigation:** for
security-critical or branchy logic, run Stryker and confirm the targeted
mutants actually die. See §6.

### 5.4 Local staged lint ≠ full-tree CI lint
Both `lint` and `lint:all` pass `--cache`, so this is **not** a cached-vs-uncached
difference — it is **scope**. The pre-commit `lint` (via lint-staged) only lints
*staged* files; `bun run lint:all` (`eslint --cache .`) lints the whole tree,
which is what CI runs — on a fresh checkout with no cache. So a violation in a
file you didn't stage passes locally and fails CI. **Always run `lint:all`
before pushing.** This has produced red CI on otherwise-good PRs.

### 5.5 Fresh worktrees need setup
A `git worktree` created for isolated work has no `node_modules` and no
generated stub. `bun install` (matches lockfile) and `bun run ensure:ui-embed`
may be required before typecheck/tests import cleanly. The preload handles the
stub for the test path specifically; typecheck does not get that for free.

---

## 6. Mutation testing (the differentiator)

### How it's configured
StrykerJS, invoked manually via `bun run mutate`. The config
(`stryker.conf.json`) is **deliberately narrow**: `testRunner: "command"`
pointed at a single test file, `mutate` scoped to a single module. A run takes
~30s–2min. It is **not** wired into `check:fast` or `check:deep` — it is a
manual, targeted instrument, not a CI gate.

Usage pattern: point `mutate` at one pure-logic module, point the command
runner at that module's test file, run, then read the surviving mutants.

### Why we use it
Line/branch coverage answers "did this line execute?" Mutation testing answers
the question that actually matters for a translation proxy: **"if this line
were wrong, would a test fail?"** A concrete example from this codebase: an
extended-thinking display gate (`if (!hasThinking)`) shipped inverted. The
function had tests and green coverage — but no test fed an input that flipped
the gate, so the bug was invisible. Post-hoc Stryker flagged the exact mutant
(`if (!hasThinking) → if (true)` *survived*). That surviving mutant is the
bug's fingerprint; running mutation testing on that module beforehand would
have caught it.

### The disposition rule for surviving mutants

> A surviving mutant is proof that **no test can distinguish the real code from
> a changed version of it.** There are exactly three honest dispositions, each
> with a required action. "Documented-equivalent" as a catch-all is **not**
> acceptable.

1. **Killable** — the behavior is observable, we just don't assert it. →
   **Write the test that kills it.** Attach it; show Survived→Killed.
2. **Dead / unreachable** — no reachable input makes this code observable. →
   **Delete the code, or encode the impossibility in the type system** so the
   branch ceases to exist. A path that can't be observed is dead code or
   redundant defense, not a test exemption.
3. **Deliberately-retained equivalent** — a provable semantic equivalence we
   consciously keep (e.g. a defensive `?.` at a trust boundary we want despite
   the contract forbidding `undefined`). → Requires a **written proof over the
   reachable input domain** plus a rationale for keeping the code. "Looks
   equivalent" / "probably fine" is rejected.

The anti-pattern we are eliminating: accepting a live mutant because "we can't
write a test to observe it." If a test can't observe it, that is a finding
*about the code* (bucket 2), not a license to move on.

**Status of this policy:** codified (issue #216). The three scope items are
complete — this rule is written into the testing docs (and linked from
`docs/architecture.md` → *Testing gotchas*), the previously-dismissed
"equivalent" survivors were re-adjudicated (the request-preprocess audit found
several were in fact **killable**, including one reachable via a
`selectedModel?: Model` parameter the public contract genuinely allows to be
`undefined`), and the hot-path sweep list is named below.

**Deliberate non-goal:** we do **not** gate CI on a mutation-score threshold.
It is slow, flaky under concurrency, and a global number invites gaming. The bar
is the *per-survivor disposition rule above*, applied during review of
test/logic PRs — not a percentage.

### Which modules to sweep — a criterion, not a hand-list
The target set is *computable*, not a matter of taste. "Branchy, pure-logic
transforms on the request path" decomposes into three mechanical signals: a
module is reachable from `src/routes/**` in the import graph, imports no I/O
sink, and carries cyclomatic complexity above a threshold. Rank that set by a
*measured* signal — surviving-mutant density from a scheduled `bun run mutate`,
or branch-density × line-coverage — and the sweep list falls out
deterministically. Human judgment sets the thresholds and the disposition rule
above; it does **not** re-pick a file list on every rename. The canonical mutate
target of record is `stryker.conf.json`. Today's standing high-value areas are
the request-path transforms: request preprocessing, the protocol translation
layers, model dispatch/selection, the completion handler's model-resolution
gate, and domain-policy matching.

---

## 7. What tests can and cannot prove here

Because the proxy sits in front of a partly-undocumented upstream, it is
important to state the boundary of our guarantees honestly:

- **Tests pin our transformation.** We can and do assert that, given input X,
  the payload we send upstream (or return downstream) is exactly Y.
- **Tests cannot pin live upstream behavior.** Claims like "`thinking.display:
  "summarized"` is what surfaces reasoning text on Copilot-served Claude" or
  "only GPT models support `/responses`" are **empirically established**, not
  contract-guaranteed, and can drift when GitHub changes the backend. Where a
  fix depends on such behavior, the test verifies that we *send the right
  thing*; the end-to-end outcome rests on captured evidence (wire logs) and
  project-recorded knowledge, and is flagged as a residual risk in the relevant
  PR.
- **Implication for reviewers:** the most valuable defensive addition here is
  not more unit tests but a **recorded-fixture / contract-canary** mechanism
  against the real upstream, so drift is detected rather than silently
  degrading. This is a gap (see §8).

---

## 8. Known gaps & candidate improvements (for the review to prioritize)

We would specifically like external judgment on these:

1. **No upstream contract canary.** Undocumented Copilot semantics can drift
   with no signal until a user reports breakage. A periodic recorded/live
   contract check would convert silent drift into a failing check. *(Highest
   strategic value, in our view.)*
2. **Mutation sweeps are manual and unscheduled.** §6 defines the disposition
   rule and a *computable* target criterion, but the pieces that would make it
   automatic — a generator that emits the target set from the import graph, and
   a scheduled `bun run mutate` that ranks by surviving-mutant density — aren't
   built yet, and results aren't archived. Risk: sweeps only run when someone
   remembers.
3. **No coverage measurement at all.** We intentionally avoid a coverage *gate*
   (§6), but we currently have no coverage *visibility* either — we cannot point
   at which modules are under-exercised without running Stryker on each. A
   reporting-only coverage signal (not a gate) may be worth adding.
4. **Shell UI has no automated assertions.** The `ui:harness` renders UIs for
   human review; there is no visual-regression or DOM-contract test. UI
   regressions rely on manual smoke + screenshots.
5. **Cross-file test-size cap friction.** Large single-domain test files
   approach the repo's `max-lines: 800` ESLint cap; independent PRs appending to
   the same file can collide and/or bust the cap on merge. Suggests a
   convention for splitting test files by concern.
6. **`mock.module` global-state hazard (§5.1)** — now partly enforced by a lint
   rule (`mockModuleLeakGuard`) that bans the fire-and-forget forms. **Residual
   gap:** the rule can't catch an *awaited-but-cross-file-leaky* mock of a shared
   module (an awaited restore doesn't reliably land on CI), so the convention
   "prefer real/injectable deps for shared modules" still rests on review.
7. **No load/performance/soak coverage** for the proxy under sustained
   concurrent request load or long-running sidecar sessions.

---

## 9. CI gates & the local equivalents

CI (`.github/workflows/ci.yml`, job `test`) runs on pushes to `main`/`dev`,
pull requests, the merge queue, and `workflow_dispatch` (used by automation
that creates PRs with `GITHUB_TOKEN`, pinned to an expected SHA). It is the
merge gate. Steps, in order:

1. **Verify dispatched SHA** — on `workflow_dispatch`, fail if the checked-out
   SHA differs from the `expected_sha` input (the branch moved).
2. Checkout, canonical Node 22.23.2 setup, and verify Node `node:sqlite`
   support (the app uses it).
3. Pinned Bun setup (`.github/actions/setup-bun`).
4. **Check Conventional Commit subjects** — on pull requests, the PR title and
   every commit subject (`bun scripts/check-commit-msg.ts --subjects`).
5. Configure the package registry, then `bun install`.
6. **Check pnpm lockfiles for rotating feed hosts**
   (`bun scripts/strip-lockfile-hosts.ts --check`).
7. **`bun run lint:all`** (full-tree ESLint, `eslint --cache .`).
8. **`bun run typecheck`** (`tsc`).
9. **`bun test`** (full suite).
10. **`bun run build`**.

Security workflows (CodeQL, trufflehog) and, on release, the gated
build/sign/publish pipeline (macOS dmg, Windows MSI verify, checksums, smoke)
run alongside. Release itself is Conventional-Commit-driven via release-please;
`test:`/`chore:`/`docs:` commits are release-silent (see `docs/architecture.md`
→ *Release & PR conventions* and `docs/release-runbook.md`).

**Local pre-merge equivalents:**

- `bun run check:fast` = `ensure:ui-embed → lint:fast → typecheck → lint:all →
  check:tokens`.
- `bun run check:deep` = `check:fast → bun test → knip`.
- **Pre-commit hook** (simple-git-hooks → lint-staged): `bun run lint --fix` +
  `scripts/secret-scan.sh` on staged files. Note this runs the staged-file
  `lint`, not full-tree `lint:all`; §5.4 still applies — run `lint:all` yourself
  before pushing.

The single most common CI-only failure is a lint error in a file the local
pre-commit hook didn't lint (it only sees staged files; §5.4). Running
`check:fast` (which calls `lint:all` over the full tree) before pushing
catches it.

---

## 10. Conventions summary (quick reference for reviewers)

- Test files: `tests/<subject>.test.ts`, colocated by subject, not by layer.
- Prefer **in-process** route testing (`server.request`) over spawning a
  listener.
- Prefer **injectable dependencies** over `mock.module` (§5.1).
- Never touch real user credentials; rely on the preload isolation (§4).
- For branchy/security-critical logic, **run Stryker and adjudicate every
  survivor** per the three-bucket rule (§6).
- Run **`lint:all`** (full tree, not just staged files) before pushing (§5.4).
- Restore your spies (`spy.mockRestore()`); the global net is a backstop (§5.2).
- Keep Bun pins in lockstep (`.bun-version` ↔ CI).
