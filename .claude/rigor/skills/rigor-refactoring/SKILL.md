---
name: rigor-refactoring
description: "Use only after rigor-mode routes a behavior-preserving structure change, cleanup, migration, or simplification to this refactoring playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/refactoring.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Refactoring

Change structure without changing behavior.

1. Pin existing behavior with a characterization test, snapshot, or equivalence harness.
2. Name the missing structure and the target shape you would build today.
3. Delete dead code, one-caller wrappers, duplicate validation, and orphan references first.
4. Move in small steps while the behavior pin stays green.
5. Migrate every caller and delete the old API in one wave. Do not leave compatibility shims.
6. Prove equivalence on the real artifact, not only through compilation.
7. Keep the change only if it reduces reader load.

Split any newly discovered feature or bug into separate work.
