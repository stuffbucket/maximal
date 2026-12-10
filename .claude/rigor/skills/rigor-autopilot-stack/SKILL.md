---
name: rigor-autopilot-stack
description: "Use only after rigor-mode routes creation and verification of a stacked change series without merging it to this stack playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-stack.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Autopilot stack

Run Autopilot full with two changes.

1. Do not merge. Stop when every pull request is green and independently verified at its current revision.
2. Stack a pull request only when it depends on the one below it. Rebase the root onto trunk and each child onto its
   parent only when authorized.
3. Re-verify any child whose effective patch changes after its parent moves.
4. Hand the verified stack to the user and make no further pushes without a new instruction.
