---
name: rigor-eval
description: "Use only after rigor-mode routes a controlled comparison, benchmark, evaluation set, or falsifiable quality experiment to this eval playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Eval

Design a blinded comparison that can change the decision.

1. Preregister variants, tasks, deterministic checks, subjective rubric, exclusions, and promotion threshold.
2. Include an unmodified control and a negative-control task when over-triggering is possible.
3. Use sanitized directories and organic user prompts. Do not reveal that alternatives or judging exist.
4. Run identical task and model cells with repeated trials when variance could flip the result.
5. Grade deterministic checks first. Use an independent blinded judge only for subjective dimensions.
6. Randomize or swap pair order and check verbosity bias.
7. Verify treatment adherence from artifacts available inside the authorized workspace, never by scanning unrelated
   private conversations.
8. Read every candidate output and reconcile disagreements with the judge.

Report the preregistration, cell results, uncertainty, blinded examples, and promote, trim, or reject recommendation.
