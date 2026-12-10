---
name: rigor-shipping
description: "Use only after rigor-mode routes authorized pull-request landing, stacked-branch integration, or merge verification to this shipping playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/shipping.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Shipping

Landing changes is outward-facing and requires explicit authorization.

1. Verify each pull request independently on the user-visible surface. An author self-check and green CI are inputs,
   not independent verification.
2. For a stack, identify the contiguous verified run from the root and stop at the first gap.
3. Confirm each verdict still covers the current patch. Record the stable patch ID covered by the verdict; re-run checks
   when behavior or dependencies changed, or when a base change produces a different patch ID.
4. After authorization, land bottom-up with the forge's normal merge mechanism. Read each PR back to confirm its
   state is merged, its base was trunk rather than its parent branch, and it was not merely queued or armed for
   auto-merge.
5. After a merge lands, retarget the next PR from the merged parent branch to trunk, move its patch onto the merge
   result, publish it with `--force-with-lease`, and apply step 3's patch-id rule before trusting its verdict. This is
   the only allowed branch or base change while the run lands. Diagnose stalls before changing any other state.
6. Stop at the verified ceiling. Extending it requires fresh evidence.

Report the run, current revisions, independent verdicts, merged state, and next gap.
