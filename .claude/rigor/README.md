# Rigor plugin

Maximal vendors the 23 `rigor-*` skills from
[stuffbucket/skills](https://github.com/stuffbucket/skills) at `84027ad`. Rigor adapts pstack's
[`poteto-mode`](https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode).
Each skill retains its MIT `LICENSE.txt`.

The plugin is off by default. Start with `/rigor:rigor-mode`; it routes the task to one playbook.

## Enable it

From the primary checkout:

```sh
claude plugin marketplace add ./.claude/rigor
claude plugin install rigor@maximal --scope local
```

Local scope enables it for you in this repository only. For one session, use
`claude --plugin-dir .claude/rigor`. Disable it with `claude plugin disable rigor@maximal --scope local`.

## Principles and playbooks

The repository uses five names verbatim from `rigor-mode`:

| Principle | Primary playbooks |
|---|---|
| Subtract before adding | `rigor-refactoring`, `rigor-perf-issue` |
| Sequence verifiable units | `rigor-feature`, `rigor-multi-phase-plan`, `rigor-refactoring`, `rigor-hillclimb`, `rigor-autonomous-run` |
| Prove it works | `rigor-bug-fix`, `rigor-feature`, `rigor-refactoring`, `rigor-visual-parity`, `rigor-session-pickup`, `rigor-shipping` |
| Minimize reader load | `rigor-opening-a-pr`, `rigor-refactoring`; commit shaping in `rigor-feature` and `rigor-bug-fix` |
| Encode lessons in structure | `rigor-authoring-a-skill`; `rigor-mode` also supplies *Build the lever*, *Model the domain*, and *Type-system discipline* |

Evidence is part of **Prove it works**, not a separate principle. Reviewer load is one case of **Minimize reader load**.
Every playbook ends with the evidence its result must report.

Each `playbook:*` issue label has a matching skill: `rigor-bug-fix`, `rigor-perf-issue`, `rigor-feature`,
`rigor-refactoring`, `rigor-investigation`, and `rigor-runtime-forensics`.

## Update from upstream

`rigor-mode/references/` is omitted because it duplicates the playbook skills and `rigor-mode/SKILL.md`. With a
current stuffbucket/skills checkout:

```sh
SKILLS=~/github/stuffbucket/skills
rsync -a --delete --exclude references "$SKILLS/plugins/stuffbucket/catalog/"rigor-* .claude/rigor/skills/
claude plugin validate ./.claude/rigor
```

Then update the commit above and `.claude-plugin/plugin.json` version to match upstream.
