# Pi model-name and price display

Optional, display-only Pi extension for the model picker shared by Herdr's CLI
and desktop terminals. Both use Pi's ordinary agent directory; there is no
separate Herdr model database to update.

The extension changes the existing `/model` and Ctrl+L picker, not the model
transport or your default selection. The list area becomes a table:

```text
  Model                  Context  Input   Output   Cache rd   Cache wr
───────────────────────────────────────────────────────────────────────
✓ GPT-6.2 Sol  default     1.05M  $2.00*  $10.00*    $0.10*    $2.50*
  Claude Opus 5.5             1M  $4.00   $20.00     $0.20     $5.00
  Qwen 3  [local]            32K     —         —         —         —
───────────────────────────────────────────────────────────────────────
  GPT-6.2 Sol                                GitHub Copilot via Maximal
  Context 1.05M   Output 128K  (Reasoning, Images)

  USD / 1M tokens  Input  Output  Cache read  Cache write
  ≤272K input      $2.00  $10.00       $0.10        $2.50
  >272K input      $4.00  $15.00       $0.20        $5.00
```

- The active row has a full-width background: the theme's `selectedBg` tinted
  toward its accent, so it stays visible on dark and translucent terminals,
  plus a bold accent name; there is no cursor glyph. Names start in the same
  column as the search text after Pi's `> ` prompt.
- One status mark: `✓` for the current model. The default model gets a quiet
  `default` word after its name. Neither is repeated in the details.
- No Provider column. Copilot via Maximal rows are unmarked; other routes get
  a short tag. The focused row's route appears in the details, right-aligned
  with the last visible column.
- The stats line lists published limits, then capabilities in parentheses.
  Disabled models keep their type and limits together, followed by `(Not
  selectable)`. Missing limits and capabilities are omitted.
- The model column is as wide as the longest name, not the terminal, so prices
  sit next to names on large screens without clipping any name. Only narrow
  terminals shorten names (ending in `…`); the details show the full name and
  search still matches full names and IDs.
- Complete prices right-align with their column headings. `*` (long-context
  rates apply) uses a separate trailing cell and never shifts a price. Base rates
  are shown in the list and every tier in the details. Published precision is
  kept (`$0.125`, `$0.0015`).
- `—` means unknown, not free. Explicitly published zero prices remain `$0.00`.
- Narrow terminals drop cache and then context columns from the list before
  shrinking names. The details footer abbreviates labels before dropping prices.
- Chat search, scopes, default saving, refresh status/errors and cancellation
  remain native. When non-chat rows are present, arrow and page navigation
  scroll one list; the disabled rows cannot select a model or set a default.

## Install for both Herdr frontends

Refresh the existing Maximal provider using the account type you use:

```sh
bun run pi:sync --account-type enterprise --include-inactive --write
```

This backs up `models.json` and updates only `providers.maximal.models` within
it. The optional `--include-inactive` flag also writes
`maximal-inactive-models.json` next to it, with non-chat IDs, names, capability
types, and any published limits and token prices. The picker reads that file on
session start or `/reload` and shows matching entries as dimmed rows in the same
scrolling list. Scroll past the chat rows or search by name, ID, or type
(for instance `decisions` or `embeddings`). The stats footer stays in place
as focus moves between chat and disabled rows or as you type a search.
The sidecar is generated from the signed-in catalog; don't share or commit it.

Then copy `index.ts`, `renderer.ts`, and `routes.ts` from this folder into
`~/.pi/agent/extensions/maximal-model-picker/` (or the same location under
`PI_CODING_AGENT_DIR`). No npm dependencies or settings edits are needed.

In existing Pi sessions in **each** Herdr frontend, run `/reload`, then reopen
`/model` or Ctrl+L. New sessions load it automatically. Reload does not replace
an older Pi executable: start a new Pi session when upgrading Pi itself. Do not
restart Herdr or terminate other sessions just to install this display change.

This extension performs no network requests and changes no credentials, models,
defaults, settings, inference parameters or audio behavior. The sync above is a
**one-shot** catalog update, not background synchronization. For automatic catalog
updates use Maximal's managed Pi integration on a proxy version supporting it;
see [Pi integration](../../docs/dev/pi-integration.md).

## Compatibility and removal

Verified against Pi 1.5.0 and 1.5.2. The exported `ModelSelectorComponent` has no
public row-renderer hook, so this adapter wraps its internal `updateList` method
and, after the native update, replaces the list container's contents with one
table component built from the selector's state (filtered models, selection,
current/default model, error and refresh messages). With non-chat rows present,
it also wraps `handleInput` for navigation and blocks confirm/default actions
when focus is on a disabled row. Those rows are never added to Pi's model array.
Recheck these version-sensitive hooks after Pi upgrades.

Shutdown and `/reload` restore the previous method only if this extension still
owns it. To remove, delete this extension directory and run `/reload` in affected
sessions. Catalog rollback is separate: the sync command prints the private backup
path; restore it only after checking for subsequent user edits.

## Tests

```sh
bun test tests/pi-model-picker.test.ts tests/pi-models.test.ts
```

The renderer tests are host-independent, with no global Pi module mocks. The
extension entry point imports host-provided Pi packages and is tested inside the
installed Pi runtime rather than through Maximal's dependency graph. Validate
narrow/wide terminals, search, scopes, selection/cancellation, default saving and
reload in an isolated agent home when changing the adapter.
