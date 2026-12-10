---
name: rigor-prototype
description: "Use only after rigor-mode routes a reversible design experiment, feasibility probe, or competing implementation choice to this prototype playbook."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/prototype.md"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
---

Use this playbook only after `rigor-mode` selects it. Apply the root skill's principles, autonomy rules, delegate contract, and evidence requirements throughout.

# Prototype

Use a throwaway artifact to settle a design choice cheaply.

1. State the decision the prototype must settle. If there is no decision, use the feature playbook.
2. Gather references only when the design space is open.
3. Build the smallest artifact in an isolated scratch directory. Avoid production abstractions and tests.
4. Put alternatives behind one labeled switcher when comparing variants.
5. Observe the actual behavior, render, output, or timing.
6. Present alternatives, evidence, tradeoffs, and a recommendation.

Say plainly that the artifact is throwaway. Hand the chosen direction to the feature workflow.
