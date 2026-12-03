# Codex integration

Maximal supports Codex CLI and Desktop as one app integration. Both surfaces use
Codex's user-level configuration, so one Apps switch controls them together.
The configurator is deliberately narrow: it changes only the provider needed to
send newly started local sessions through Maximal.

The Maximal configurator does not run Codex or issue an inference request during
configuration, detection, enable, disable, reconciliation, or verification.
Detection only inspects expected filesystem artifacts. A `codex.cmd` file can
identify a Windows npm install, but Maximal never executes it.

## Owned Codex settings

Codex reads the user file at `$CODEX_HOME/config.toml`, or
`~/.codex/config.toml` when `CODEX_HOME` is unset. Maximal owns only:

1. the top-level `model_provider` selector; and
2. one uniquely named `[model_providers.<id>]` table plus its `auth` subtable.

The provider points at the proxy's port (`http://127.0.0.1:<port>/v1`,
4141 by default), uses the Responses wire API,
and describes an inert command-backed API-key lookup. Maximal writes that
command and its arguments as data; it does not invoke the helper while
configuring Codex. Codex may invoke Maximal's helper later when it needs a key.

### Never changed

Maximal never changes Codex model, review, reviewer, approval, sandbox, trust,
login, authentication, cloud, MCP, feature, project, or profile settings. It
does not copy, mutate, or depend on Codex's private model catalog or automatic
review mechanism.

The guarantee applies to a newly started **local** Codex session whose effective
provider comes from the user-level default. Restart Codex and start a new local
session after enabling or disabling routing. Explicit command-line, admin,
project, or profile overrides may take precedence. Cloud or remote execution is
outside this integration and may not use the local user configuration.

## Ownership, reversal, and recovery

Maximal records versioned, profile-aware ownership metadata in comments beside
the managed provider. The metadata retains the owning Maximal profile, the
original top-level selector, the chosen provider ID, and a semantic fingerprint
of the owned values. Apply and revert preserve unrelated bytes, comments,
ordering, quote style, and newline style. Repeated apply is a no-op when the
effective owned state is already current.

On disable or shutdown, Maximal restores the original selector and removes only
provider content whose marker belongs to the current profile and still matches
its ownership record. A file created solely by Maximal is removed after a
complete revert. A pre-existing file is restored byte-for-byte when its owned
content has not changed. Limiting boot reconciliation and shutdown cleanup to
the owning profile prevents development profiles that share `$CODEX_HOME` from
alternately applying and reverting each other’s route.

A complete, valid marker owned by another Maximal profile or copy is reported as
an other-Maximal conflict. Settings → Apps can replace it only after the person
confirms the explicit override; the replacement transfers routing ownership to
the current profile, so the other copy stops managing Codex. The override is
accepted only for a valid Maximal marker whose owned values still match its
fingerprint. It never authorizes Maximal to overwrite arbitrary Codex settings.

If a person or another tool changes or references owned content after setup,
Maximal preserves that content and reports `cleanup-required` instead of
claiming success. Review the user-level `config.toml`, identify the provider ID
inside the `# >>> maximal codex routing` ownership block, and manually remove or
repair only that routing entry. Foreign, damaged, partial, duplicate, or
user-edited ownership markers are a hard conflict: Maximal does not guess which
content is safe to remove or offer the other-Maximal override.

Routing intent is stored in Maximal's validated `config.json` under
`apps.codex.enabled`. Boot reapplies routing only when that intent is true.
Normal shutdown temporarily reverts the owned routing while preserving intent
for the next boot.

## Model catalog

Codex asks `/v1/models?client_version=<version>` for its own catalog shape
(`{ "models": [ModelInfo] }`) and merges it into its bundled catalog, slug by
slug. Maximal answers that request, and only that request, with a `models`
list next to the usual OpenAI `data` list; without `client_version` every
client gets exactly the shape it got before, embeddings included.

The list covers the Copilot models that support the Responses API, since Codex
speaks nothing else. Each entry needs Codex's system prompt, so, like LiteLLM
and opencodex, Maximal answers from a pinned snapshot of Codex's own catalog
in `src/apps/codex/data/codex-catalog.json` (openai/codex, Apache-2.0):

- A model Codex already knows keeps Codex's entry (prompt, tool mode), with
  its context window and reasoning efforts clipped to what Copilot serves and
  the OpenAI-backend features Copilot can't honor turned off: WebSocket
  transport, Responses Lite, the paid "Fast" service tier and hosted search.
- Any other model gets Codex's own fallback prompt, the one Codex uses for an
  unknown model anyway, plus Copilot's context window, efforts and image
  support.

Each entry sets `auto_review_model_override` to its own slug. Codex's
automatic permission review runs at low effort and would otherwise ask for
`codex-auto-review`, which Copilot doesn't serve; the task model reviews its
own actions instead.

A Modelfile (see [`modelfiles.md`](../modelfiles.md)) adds an entry to this
catalog for each of its names (file name and `ALIAS`es): the entry of its
`FROM` model under that slug, with `default_reasoning_level` set to the
Modelfile's effort (the nearest level the entry lists) and `context_window`
and `max_context_window` set to its `num_ctx` (an `auto_compact_token_limit`
above that is dropped). Only a `FROM` model that is itself in this catalog
gets an entry. An `ALIAS` that is already a slug replaces that entry and keeps
its display name; a file whose own name is a slug isn't listed.

Re-pin the snapshot when a Codex release changes the catalog shape or prompts:
`bun scripts/pin-codex-catalog.ts <openai/codex tag>`.

## Generic model mappings

`modelMappings` in Maximal's `config.json` aliases requested model IDs before
live model lookup on the root Messages, Responses, Chat Completions, and token
counting ingress routes. This facility is generic and is not tied to Codex.
Provider-scoped routes are excluded, and mapping aliases are not advertised by
`/v1/models`.

Rules are ordered. First match wins, matching is case-sensitive, and resolution
is one pass: a mapped target is not mapped again. Exact and glob match the whole
model ID. Glob supports only `*` and `?`. Regex also matches the whole ID and
allows either no flags or the `u` flag.

A config missing `modelMappings` is backfilled with this editable default:

```json
{
  "modelMappings": [
    {
      "match": {
        "type": "exact",
        "value": "codex-auto-review"
      },
      "target": "gpt-5.6-luna"
    }
  ]
}
```

An explicit array replaces the default; an explicit `[]` disables mappings. A
matched target must exist in the live catalog, be enabled, and support the
incoming endpoint. If it does not, Maximal returns a structured local HTTP 400
and does not send the alias or target upstream.
