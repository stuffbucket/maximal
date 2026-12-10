---
name: rigor-perf-issue
description: "Use only after rigor-mode routes one measured performance defect, latency regression, throughput issue, or memory problem to this performance playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/perf-issue.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Performance issue

1. Capture a representative baseline and record workload, environment, sample count, and noise.
2. Trace the measured path. Try, in order: stop unused work; avoid repeating it; do less; defer it; hide it off the
   critical path; run independent work concurrently; make it cheaper.
3. Stop at the first approach that meets the target without harming behavior.
4. Implement one evidence-backed change at a time.
5. Capture the post-change measurement with the same harness and compare artifacts.
6. Run correctness checks and explain the number.

Report baseline, final value, delta, confidence or noise, workload, and artifact paths.
