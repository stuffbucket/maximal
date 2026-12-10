---
name: rigor-pause-safely
description: "Use only after rigor-mode routes a durable handoff or safe pause that must preserve state, evidence, and a precise restart point to this playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/pause-safely.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Pause safely

1. Finish or back out the current atomic step. Start nothing new and stop delegates.
2. Take no new outward-facing or irreversible action merely to pause.
3. Make edits durable without discarding unrelated work. If committing was not authorized, leave the tree intact and
   record exact paths instead of creating a commit.
4. Write a resume note with goal, progress, evidence, state, next action, key files, and gotchas.
5. Report what is on disk, what remains only in the note, and the first action on resume.
