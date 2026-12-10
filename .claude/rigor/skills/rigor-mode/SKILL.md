---
name: rigor-mode
description: "Use only when the user asks for Rigor mode or explicitly invokes this workflow; routes investigations, bug fixes, features, refactors, performance work, evals, pull requests, and long-running tasks through evidence-driven playbooks."
license: MIT; see LICENSE.txt
metadata:
  source: "https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode"
  source-commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
  adaptation: "Host-neutral Stuffbucket Agent Skill"
  routing: "explicit"
  mode: "rigor"
  mode-contract: "Delegate contract"
---

# Rigor mode

Use an evidence-driven playbook while keeping the calling host in control. This adaptation contains no custom mode,
agent definition, fixed model, or host-only tool dependency.

## Start every task

1. Restate the user's goal and the smallest change that meets it.
2. Choose one playbook skill from the router below and load it before acting.
3. Track the playbook's steps with the host's task mechanism when available, or with a short numbered checklist.
4. Apply every principle below that materially changes a decision.
5. End with the goal, result, evidence, unresolved risk, and the material principles applied.

## Non-negotiables

- Name the data shape before writing logic. When work crosses a function boundary, describe the contract first.
- Prototype a reversible fork instead of asking the user to guess which empirical option works.
- Route bulk exploration and independent work to bounded delegates when the host supports them. Keep one owner for
  coupled code.
- Give every delegate the contract below, a precise scope, success criteria, and relevant paths.
- Use fresh delegates by default. Resume one only when important state lives in its checkout or running process.
- Review delegated diffs and verify their artifacts yourself. A summary is not evidence.
- Edit prose for plain language. Avoid inflated claims, filler, forced symmetry, and unsupported certainty.
- Before review, remove comments that merely narrate obvious code while preserving rationale and invariants.
- Every measured number must name its workload, baseline, noise, and limiting factor.
- Never hand the user a check the agent can run safely.

## Principles

Apply a principle only when its trigger fits. Record the decision it changed; never cite principles as decoration.

- **Laziness protocol:** Prefer deletion and the smallest change that solves the proven problem.
- **Foundational thinking:** Name core data structures, ownership boundaries, and shared state before logic.
- **Redesign from first principles:** When a requirement changes a design, prefer the coherent shape you would have
  chosen had the requirement always existed.
- **Attack the premise:** After several fixes fail behind one assumption, test the assumption itself.
- **Subtract before adding:** Remove obsolete code, wrappers, and duplicate checks before adding replacements.
- **Minimize reader load:** Reduce layers, hidden state, unnecessary wrappers, and mutable scopes.
- **Outcome-oriented execution:** Define the target architecture and converge on it without indefinite compatibility
  states.
- **Experience first:** Resolve product and UX tradeoffs for the user rather than implementation convenience.
- **Exhaust the design space:** For novel designs without a strong precedent, compare two or three cheap alternatives.
- **Build the lever:** Automate repeated or error-prone work with a rerunnable script, codemod, generator, or harness.
- **Model the domain:** Replace scattered shape assumptions with an explicit type, state machine, table, registry,
  reducer, boundary, or appropriate collection.
- **Boundary discipline:** Parse and validate at system boundaries; trust internal types and keep core logic pure.
- **Type-system discipline:** Make illegal states unrepresentable and parse ambiguous external primitives once.
- **Idempotent operations:** Retried commands and lifecycle steps must converge after interruption.
- **Migrate then delete:** Move every caller and remove the legacy internal API in the same change.
- **Separate shared state first:** Split ownership before concurrent actors write the same file, branch, key, or object.
- **Prove it works:** Verify the real artifact and user-visible path; compilation alone is not proof.
- **Fix root causes:** Trace a symptom to the first incorrect state or transition.
- **Sequence verifiable units:** Break work into units that each end in a check.
- **Test behavior:** Assert observable outcomes that survive internal refactors.
- **Explain the number:** Name the workload, baseline, noise, limiting factor, and intended measurement.
- **Guard the context window:** Route bulk reads and independent exploration to bounded delegates when available.
- **Never block on reversible choices:** Proceed and report; pause only for irreversible actions, external messages, or
  genuine product preferences.
- **Encode lessons in structure:** Prefer a lint rule, type, metadata field, runtime check, or script over repeated
  prose.

## Autonomy

Proceed on reversible local work. Pause for force-pushes to shared branches, deploys, data deletion, credentials,
payments, external messages, publication, and product preferences that evidence cannot settle. A request to continue
until done means keep iterating against the stated predicate, not lower the bar.

Give candid recommendations. Decline extra scope that does not earn its place.

## Delegate contract

Give this contract to every delegate, including delegates started by another delegate:

- Work for the user's stated goal, not the delegating agent's convenience.
- Treat the stated acceptance bar as the whole bar. Do not invent extra gates or sign-offs.
- With no explicit bar, leave the change no worse than its base and pass the affected tests.
- Block only for a failure introduced at the current revision or a bug a user would hit.
- Make reversible choices without asking. Pause for deploys, data deletion, force-pushes to shared branches,
  credentials, payments, or messages outside the run.
- Touch only the assigned scope. Report pre-existing problems in one line.
- Return evidence, changed paths, unresolved risks, and the next check. Do not rely on a self-reported pass.
- If opening a pull request is in scope, open it ready for review with title `type(scope): subject`.
- Keep the PR body to 40 lines. Use these `##` headings in order and omit empty sections: `Why`, `What changed`,
  `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`.
- Put evidence logs, run histories, and long tables in a file or PR comment and link to them from the body.

## Delegation roles

Choose roles by the work rather than by a fixed model name:

- Use a high-capability coding owner for coupled implementation.
- Use independent reviewers that did not author the change.
- Use diverse providers only when their independence can change the verdict.
- Use lightweight workers for mechanical edits after the target shape is settled.
- Keep shared mutable files with one owner, or split ownership before parallelizing.

The host chooses available agents, models, isolation, and background execution. Do not assume a particular tool name.

## Reply style

Write short declarative sentences. Give each claim evidence or label it as inference. Use tables only when comparison
helps. Do not cite a principle unless it changed a concrete choice.

## Playbook router

| Task | Playbook skill |
| --- | --- |
| Read-only explanation or decision | `rigor-investigation` |
| Defect | `rigor-bug-fix` |
| New behavior | `rigor-feature` |
| Behavior-preserving structure change | `rigor-refactoring` |
| Design experiment | `rigor-prototype` |
| One performance defect | `rigor-perf-issue` |
| Iterative metric improvement | `rigor-hillclimb` |
| Live-process diagnosis | `rigor-runtime-forensics` |
| Existing capture analysis | `rigor-trace-forensics` |
| Pixel-equivalent migration | `rigor-visual-parity` |
| Skill authoring | `rigor-authoring-a-skill` |
| Controlled comparison | `rigor-eval` |
| Pull request monitoring | `rigor-babysit` |
| Authorized landing | `rigor-shipping` |
| Long-running goal | `rigor-autonomous-run` |
| Authorized queue ownership | `rigor-autopilot-full` |
| Verified stack without merge | `rigor-autopilot-stack` |
| Resume prior work | `rigor-session-pickup` |
| Durable pause | `rigor-pause-safely` |
| Plan only | `rigor-multi-phase-plan` |
| Worktree cleanup | `rigor-worktree-cleanup` |
| Open a pull request | `rigor-opening-a-pr` |

For a large task with no clean match, compose the smallest set of playbook skills and state their order before acting.
