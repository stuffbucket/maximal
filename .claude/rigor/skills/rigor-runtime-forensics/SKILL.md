---
name: rigor-runtime-forensics
description: "Use only after rigor-mode routes diagnosis of a live process, hang, crash, leak, contention issue, or runtime anomaly to this forensics playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/runtime-forensics.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Runtime forensics

Diagnose a live process. Do not fix it unless asked.

1. Capture the matching signal: CPU profile, heap snapshot, trace, logs, or another real artifact.
2. Reduce it to the hot path, retainer chain, blocked thread, or loop firing without input.
3. Confirm the mechanism with bounded instrumentation when safe.
4. Map the finding to a source file, symbol, and line.
5. Return the signal, reduced finding, proof, source location, and artifact paths.

Route confirmed causes to bug fix or performance work.
