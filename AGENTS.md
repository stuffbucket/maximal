# Project instructions

An index of where knowledge lives. Read the linked doc before acting in its area.

## Engineering principles

Named as in `rigor-mode` ([`.claude/rigor/README.md`](.claude/rigor/README.md)).

- **Subtract before adding.** Remove, reuse, or simplify first.
- **Sequence verifiable units.** Each unit ends in a check; pass it before starting the next.
- **Prove it works.** Verify the real user-visible path and report the evidence; passing tests alone isn't proof.
- **Minimize reader load.** Fewer layers, wrappers, hidden state, and review noise.
- **Encode lessons in structure.** Prefer a lint rule, type, test, or script over prose.

## Before you…

| Do this | Read this first |
|---|---|
| Run a script, set up dev, iterate on the Tauri UI | [`docs/commands.md`](docs/commands.md) |
| Write any code | [`docs/code-style.md`](docs/code-style.md) |
| Touch routing, middleware, model dispatch, config, token store, diagnostics, or the Tauri sidecar | [`docs/architecture.md`](docs/architecture.md) |
| Write or change tests | [`docs/architecture.md`](docs/architecture.md) → *Testing gotchas* |
| Use worktrees, parallel agents, stashes, or delete a branch | [`docs/architecture.md`](docs/architecture.md) → *Parallel-agent convention* |
| Open or merge a PR, or cut a release | [`docs/architecture.md`](docs/architecture.md) → *Release & PR conventions*; [`docs/release-runbook.md`](docs/release-runbook.md); [`CONTRIBUTORS.md`](CONTRIBUTORS.md) |
| File or label an issue | [`docs/architecture.md`](docs/architecture.md) → *Issue labels* |
| Change `.bun-version` or a workflow `bun-version:` | [`docs/bun-version-policy.md`](docs/bun-version-policy.md) |
| Touch HTML, CSS, or components | [`.design-context.md`](.design-context.md) (overrides this file), then [`docs/design/failure-modes.md`](docs/design/failure-modes.md) |
| Touch the Claude Code integration | [`docs/plugins.md`](docs/plugins.md) |
| Touch the Codex integration | [`docs/dev/codex-integration.md`](docs/dev/codex-integration.md) |
| Touch `packages/figjam-*` | [`docs/dev/figjam.md`](docs/dev/figjam.md) |
| Touch a `/v1/messages` or client-auth wire contract | [`docs/spec/wire/`](docs/spec/wire/) |
| Touch `shell/src/i18n/` | [`docs/dev/i18n.md`](docs/dev/i18n.md) |
| Dismiss a CodeQL alert, or change Copilot coupling or the site version manifest | [`docs/decisions/`](docs/decisions/) |

**The code is the authority.** Docs describe current behavior only, with no plans or history. When a doc disagrees with the code, fix it in the same change.
