---
name: rigor-worktree-cleanup
description: "Use only after rigor-mode routes inspection and safe cleanup of Git worktrees and branches to this non-destructive cleanup playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/worktree-cleanup.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Worktree cleanup

Cleanup can destroy uncommitted work. Inspect first and get explicit approval before removal.

1. Run `git status` in the primary worktree and list every worktree from Git rather than guessed paths.
2. Classify each by branch, merge or patch-equivalence state, age, size, uncommitted changes, and known active use.
3. Treat the classification as advice, not permission. User-designated active work always wins.
4. Never remove a worktree with tracked or untracked changes until the user reviews the paths and approves loss or
   preservation.
5. Remove only the confirmed set with the least destructive supported command, then prune metadata.
6. Re-list worktrees and report reclaimed space. Do not clean unrelated caches or simulator data without separate
   authorization.
