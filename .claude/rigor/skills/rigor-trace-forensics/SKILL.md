---
name: rigor-trace-forensics
description: "Use only after rigor-mode routes analysis of an existing trace, profile, capture, log bundle, or recording to this trace-forensics playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/trace-forensics.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Trace forensics

Analyze an existing capture as a fixed dataset. Do not rerun it.

1. Identify the format and choose a parser.
2. Convert large captures into a queryable form before reading them manually.
3. Find dominant frames, call paths, retainer chains, blocked threads, or wait reasons.
4. Resolve symbols to source locations. If symbols are absent, state that limitation.
5. Diff paired captures when available. Otherwise label the strongest supported hypothesis as unconfirmed.
6. Return cited findings and artifact paths, not a fix.
