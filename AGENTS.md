# Project instructions

An index of where knowledge lives, not a copy of it. Read the linked doc before acting in its area.

## Engineering principles

Apply these by their `rigor-mode` names; [`.claude/rigor/README.md`](.claude/rigor/README.md) maps them to the optional plugin.

- **Subtract before adding.** Remove, reuse, or simplify before adding code, files, dependencies, or docs.
- **Sequence verifiable units.** Split work into units that each end in a check; verify one before starting the next.
- **Prove it works.** Verify the real artifact and user-visible path, and report the evidence. Compilation and tests alone may not prove behavior.
- **Minimize reader load.** Reduce layers, hidden state, unnecessary wrappers, mutable scope, and review noise.
- **Encode lessons in structure.** Prefer a lint rule, type, test, runtime check, or script over repeated prose.

## When you're about to…

| Do this | Read this first |
|---|---|
| Run any script (`bun run …`), set up dev, iterate on the Tauri UI | [`docs/commands.md`](docs/commands.md) |
| Write any code | [`docs/code-style.md`](docs/code-style.md) |
| Touch routing, middleware, model dispatch, config, token store, diagnostics, or the Tauri sidecar | [`docs/architecture.md`](docs/architecture.md) |
| Write or modify tests (especially mocks) | [`docs/architecture.md`](docs/architecture.md) → *Testing gotchas* |
| Spawn parallel agents, make a worktree, or touch a stash | [`docs/architecture.md`](docs/architecture.md) → *Parallel-agent convention* |
| Open or merge a PR, change commit conventions, or cut a release | [`docs/architecture.md`](docs/architecture.md) → *Release & PR conventions*; [`docs/release-runbook.md`](docs/release-runbook.md); [`CONTRIBUTORS.md`](CONTRIBUTORS.md) |
| File, label, or triage an issue | [`docs/architecture.md`](docs/architecture.md) → *Issue labels* |
| Change `.bun-version` or any workflow `bun-version:` (they move together) | [`docs/bun-version-policy.md`](docs/bun-version-policy.md) |
| Touch HTML, CSS, or component code | [`.design-context.md`](.design-context.md), then [`docs/design/failure-modes.md`](docs/design/failure-modes.md) before a non-trivial change. Design context overrides this file. |
| Touch the Claude Code integration (`settings.json`, `apiKeyHelper`) | [`docs/plugins.md`](docs/plugins.md) |
| Touch the Codex integration | [`docs/dev/codex-integration.md`](docs/dev/codex-integration.md) |
| Touch the FigJam agent (`packages/figjam-*`) | [`docs/dev/figjam.md`](docs/dev/figjam.md) |
| Touch a `/v1/messages` or client-auth wire contract | [`docs/spec/wire/`](docs/spec/wire/) |
| Touch i18n catalogs or wording (`shell/src/i18n/`) | [`docs/dev/i18n.md`](docs/dev/i18n.md) |
| Dismiss a CodeQL alert, or change Copilot coupling or the site version manifest | [`docs/decisions/`](docs/decisions/) |

**The code is the authority.** Docs describe current behavior only: no plans, research notes, or history. If a doc disagrees with the code, fix it in the same change.

## Git safety

- **Never `git stash pop` or `apply` in a shared working tree.** Use a worktree for isolated work.
- **Never `git branch -D`;** tidy with `bun run git:tidy`. Keep the primary checkout detached at `origin/main`; never check out `main` in a worktree.
- **PR titles and commit subjects are Conventional Commits** (`feat:`, `fix:`, `chore:`, …); hooks and CI enforce them.
