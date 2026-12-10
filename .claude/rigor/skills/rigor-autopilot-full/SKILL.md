---
name: rigor-autopilot-full
description: "Use only after rigor-mode routes explicitly authorized ownership of a change queue through review, repair, and landing to this full-autopilot playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Autopilot full

Use only with explicit authorization for the queue and merge scope.

1. Record operator-owned gates and items outside the grant. They stop at merge-ready.
2. Assign one isolated owner per change. Each owner keeps durable checkpoints, proves the real behavior, and reports
   every revision. Force-push only the owner's own branch, with `--force-with-lease` pinned to the last revision that
   owner pushed or took over. Stop and report any push the owner did not make.
3. Keep independent changes based on trunk. Stack only genuine dependencies.
4. At code-ready, run independent verification lanes that did not write the code. Require a live behavior lane for
   user-facing work.
5. Block only on a demonstrated user-visible bug, failed required gate, or newly wrong shipped documentation.
6. Before merge, verify the tested patch is what will land. Re-run when relevant base changes affect it. If trunk would
   require a third rebase after merge preparation began, hold and report instead of continuing to churn the branch.
7. Merge only inside the explicit grant. Never bypass forge-enforced approval. Any loosened gate, including a raised
   budget or allowlist entry, requires a verifier's proof and a fresh countersign from the orchestration owner. Remove
   disabled or soft-failed checks; they no longer guard any case.
8. Monitor owners and replace stalled work from durable state. On a stop request, issue a zero-writes hold.

Report every change's owner, revision, verdict, merge state, gates, and follow-ups.
