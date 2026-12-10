---
name: rigor-autonomous-run
description: "Use only after rigor-mode routes a long-running goal with an explicit completion predicate and bounded autonomy to this autonomous-run playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autonomous-run.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Autonomous run

1. State a checkable exit predicate before the first iteration.
2. Choose an event-driven wake mechanism when the host supports it, with a long fallback heartbeat. Otherwise use a
   cadence appropriate to how quickly the state can change.
3. Make the smallest evidence-backed change, check the predicate, and discard changes that do not help.
4. Address reversible blockers that support the goal. Pause for irreversible actions or genuine product choices.
5. Record each iteration and whether the predicate moved.
6. Pivot after a plateau. Do not relax the predicate to declare success.
7. Stop when the predicate passes or when a concrete dead end is proven.
