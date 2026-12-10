---
name: rigor-feature
description: "Use only after rigor-mode routes a request for new behavior or a product capability to this contract-first feature playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/feature.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Feature

1. Trace the affected subsystem and name the user-visible outcome.
2. Name the data shape and function boundaries before logic.
3. Record a throughput checkpoint: blocking work, independent workstreams, shared mutable state, and the smallest
   safe decomposition. Mark genuinely inapplicable dimensions with a reason.
4. Compare alternatives when the design is contested. Prototype empirical forks instead of debating them.
5. Implement in verifiable units. Parallelize only disjoint ownership.
6. Verify on the real surface and run affected automated checks.
7. Shape commits in dependency order when commits are requested.

Report what changed, why this shape won, the throughput checkpoint, evidence, and open decisions.
