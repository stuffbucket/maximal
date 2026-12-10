---
name: rigor-multi-phase-plan
description: "Use only after rigor-mode routes a plan-only request for phased, dependency-aware work with verification gates to this planning playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/multi-phase-plan.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Multi-phase plan

The plan is the deliverable. Do not implement it.

1. Skip planning for an obvious one- or two-file change.
2. Settle empirical forks with prototypes. Ask only about preferences evidence cannot decide.
3. Open with the goal, dependency graph, independent branches, landing order, and ownership boundaries.
4. Give each phase one independently verifiable outcome, affected files, dependencies, and pass predicate.
5. Include static, runtime, and performance verification where applicable. Tests alone may not prove user behavior.
6. Identify review-gated or irreversible phases.
7. Return the plan path or full plan and stop until execution is requested.
