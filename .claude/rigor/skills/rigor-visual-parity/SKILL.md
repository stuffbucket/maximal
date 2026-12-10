---
name: rigor-visual-parity
description: "Use only after rigor-mode routes a pixel-equivalent UI migration, visual reproduction, or screenshot-matching task to this parity playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/visual-parity.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Visual parity

Treat the baseline as immutable and verify equivalence with image comparison.

1. Capture baseline states before migration.
2. Do not alter the baseline, harness, or component structure merely to make a diff pass.
3. Migrate shared primitives first, then one component at a time.
4. Capture each target state on the same surface and compare images.
5. Investigate every nonzero delta. Do not claim parity by eye.
6. Report each component, baseline location, diff result, and remaining work.
