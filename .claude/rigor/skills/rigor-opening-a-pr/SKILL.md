---
name: rigor-opening-a-pr
description: "Use only after rigor-mode routes preparation and opening of a pull request with concise rationale and verification evidence to this playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/opening-a-pr.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Opening a pull request

Opening a pull request is outward-facing. Confirm authorization unless the user already asked for it.

1. Run `git status` and keep unrelated changes out of the branch and commits.
2. Verify the current branch, base, and required checks.
3. Use a conventional title: `type(scope): subject`.
4. Keep the body under about 40 lines with applicable headings in this order: `Why`, `What changed`, `Scope`,
   `Tradeoffs`, `Blast Radius`, `Verification`.
5. Include only rejected alternatives a reviewer would otherwise ask about.
6. Open ready for review unless the user asked for a draft.
7. Report the URL and checks run. Opening a PR does not authorize merging or continued babysitting.
