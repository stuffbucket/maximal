---
name: rigor-investigation
description: "Use only after rigor-mode routes a read-only explanation, repository investigation, architecture question, or evidence-based decision to this playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/investigation.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Investigation

Produce a cited explanation or recommendation. Do not modify code.

1. Restate the question and identify the code, artifact, or behavior that can answer it.
2. Trace the relevant paths. Use history only when the question asks why something exists.
3. Distinguish observed facts, inferences, and unknowns.
4. For a decision, compare realistic alternatives and recommend one with tradeoffs.
5. Return an overview, key concepts, mechanism, locations, and gotchas.

If the investigation reveals implementation work, stop after the diagnosis and route the next task to bug fix,
feature, or performance work.
