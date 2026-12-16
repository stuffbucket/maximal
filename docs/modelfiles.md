# Modelfiles

A Modelfile gives a model a name of your own. Save `fast-review.Modelfile` in
Maximal's `models` folder and every client can ask for `fast-review`: Maximal
sends the request to the model the file names, with the reasoning effort and
context window the file sets. The format follows [Ollama's Modelfile](https://docs.ollama.com/modelfile),
with two instructions.

## Where files go

Put them in `<app dir>/models`, next to `config.json`. The app dir is:

| Platform | App dir |
| --- | --- |
| macOS, Linux | `~/.local/share/maximal` |
| Windows | `%APPDATA%\maximal` |
| Any | `MAXIMAL_CONFIG_DIR` (deprecated: `COPILOT_API_HOME`), when set |

Maximal creates the folder when it starts, and watches it: a new, changed or
removed file takes effect within a moment, without a restart. It also
rereads the folder on every model list (`GET /models`) and at the first
request of each new client session (a new conversation, or one after
`/clear`), so changes are picked up there even where the folder can't be
watched (some network or synced folders; Maximal logs it). Other requests
don't read the folder.

Files in `models/disabled/` are ignored: not loaded, never in a clash, not
listed. Moving a file there is how to turn it off, and moving it back turns
it on again. Maximal never deletes a file.

## Naming a file

The model name is the file name without `.Modelfile`, which is
case-insensitive. A name starts with a letter or digit, then letters, digits,
`_`, `.` or `-`, up to 80 characters in all. Names are case-sensitive in
requests. A file that isn't named this way is skipped without a warning.

A file also answers to each name its `ALIAS` lines give. Names are matched
in Copilot's form: `claude-opus-5-5-20260301` and `claude-opus-5.5` are the
same name. If two files claim the same name, by file name (on a file system
that tells `opus.Modelfile` from `opus.modelfile`) or by `ALIAS`, neither file
is used, under any of its names: both are in conflict until only one claims
the name. A file that doesn't parse still claims its name and its `ALIAS`
names, so it blocks them too.

## The format

The format is Ollama's, plus two things of Maximal's: `ALIAS` and
`PARAMETER reasoning_effort` / `on_unsupported`. Instructions are
case-insensitive, a line starting with `#` is a comment, and blank lines are
ignored, except inside a quoted value.

A value may be quoted with `"` or `"""`, and either may span lines. A `"""`
value ends at the next `"""`. A `"` value ends at the first line that ends
with `"`, as in Ollama, so a `"` inside a line is part of the value. The
quotes are removed, and so is a line break just inside either quote (Ollama
keeps it). There are no escapes: a `\` is kept as written. A quote that is
never closed is an error naming the line it opens on.

| Instruction | Meaning |
| --- | --- |
| `FROM <model id>` | The model to run. Required, exactly once. It must be a chat model in the Copilot catalog, by its Copilot id (`claude-opus-4.7`) or the dash-date form Maximal's Anthropic model list shows (`claude-opus-4-7-20260301`). Another Modelfile's name isn't allowed, and neither is a file path. |
| `ALIAS <name>` | Any number of times. Another name the file answers to: letters, digits, `_`, `.`, `-`, `:` and `/`, starting with a letter or digit, up to 128 characters. It may be a real model id: then requests for that id get this file (see below). Not the file's own name, and not twice. Maximal's. |
| `PARAMETER <name> <value>` | At most once each, except `stop`. See the table below. |
| `SYSTEM <text>` | At most once. A system prompt (see Settings for how it combines with the client's). |
| `MESSAGE <role> <text>` | Any number of times; the role is `system`, `user` or `assistant`. Example turns placed before the client's conversation; a `system` one is added to the system prompt after `SYSTEM`. |
| `TEMPLATE`, `ADAPTER` | At most once each. For local models; a Copilot model can't use them. |
| `LICENSE <text>` | Any number of times; kept with the file. |
| `REQUIRES <version>` | At most once. Ignored for a Copilot model. |
| `CAPABILITY <name>` | Any number of times; kept with the file. |

| Parameter | Value |
| --- | --- |
| `reasoning_effort` | `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`. Maximal's: Ollama sets thinking per request. |
| `num_ctx` | The context window: a whole number of tokens, or a number followed by `k` or `m`, such as `200k` or `1m`. |
| `num_predict` | The output token limit: a whole number of 1 or more, or `-1` for no limit (the same as leaving it out). |
| `temperature` | 0 to 2. |
| `top_p`, `min_p` | 0 to 1. |
| `top_k` | A whole number of 1 or more. |
| `seed` | A whole number. |
| `stop` | A stop sequence; repeat the line for more. |
| `repeat_penalty` | 0 or more. |
| `repeat_last_n` | A whole number of -1 or more. |
| `draft_num_predict` | A whole number of 0 or more. |
| `on_unsupported` | `drop`, `warn` (the default) or `error`: what happens when a setting can't be applied (see Settings). Maximal's. |

Anything else, or a value out of range, is an error that names the line.
Only the first error in a file is reported.

```
# fast-review.Modelfile
FROM gpt-5.4
PARAMETER reasoning_effort low
```

```
# opus.Modelfile: a client that can only send claude-opus-5.5 gets these
# settings, and one that can be configured can send opus.
FROM claude-opus-5.5
PARAMETER reasoning_effort high
ALIAS claude-opus-5.5
SYSTEM """Answer in British English.
Keep replies short."""
```

A file written for Ollama loads, but its `FROM` names an Ollama model, so it
is `unavailable` until `FROM` names a Copilot model. A file exported by
`ollama show --modelfile` starts with a `FROM` that is the path of a weights
file, and Maximal names that line:
`FROM "<path>" is a file path; FROM names a Copilot model id`. With that line
replaced by a Copilot model id, the rest of the export loads.

## Settings

For the model serving a request, each setting in the file is in exactly one
of three states:

| State | When | The request sent upstream |
| --- | --- | --- |
| unset | The file doesn't set it. | Untouched: the client's value, if any, is sent. |
| applied | The file sets it and the model takes it. | The file's value, replacing the client's. |
| switched off | The file sets it, but this model can't take it. | Without that field, whichever side sent it. |

Requests that don't go through a Modelfile are never changed.

How each setting is applied:

- `SYSTEM` (and `MESSAGE system`) goes before the client's system prompt:
  `system` on `/v1/messages`, `instructions` on `/responses`, a system message
  ahead of the client's on `/chat/completions`.
- `MESSAGE user` and `assistant` turns go before the client's conversation,
  in file order (on `/chat/completions`, after the system messages).
- `num_predict` becomes `max_tokens` (`/v1/messages`, `/chat/completions`)
  or `max_output_tokens` (`/responses`). Above the model's output limit it is
  cut to the limit. A `/v1/messages` request served through the Responses
  API is sent with at least 12,800, so a smaller `num_predict` is raised to
  that. When the client asks for a thinking budget that doesn't fit under
  `num_predict` (Anthropic needs it lower), the budget is lowered to fit (at
  least 1,024). Each of these counts as a change for `on_unsupported`.
- `/v1/messages/count_tokens` counts the `SYSTEM` text and example turns too.
- `temperature`, `top_p`, `top_k`, `seed` and `stop` are sent where the
  route has a field for them: `/v1/messages` takes `temperature`, `top_p`,
  `top_k` and `stop` (as `stop_sequences`); `/responses` takes `temperature`
  and `top_p`; `/chat/completions` takes `temperature`, `top_p`, `stop` and
  `seed`. A `/v1/messages` request served through Responses keeps only
  `top_p`, and one served through chat completions `temperature`, `top_p` and
  `stop`. Claude models with adaptive thinking take none of `temperature`,
  `top_p` and `top_k`, and other Claude models take `temperature` or `top_p`,
  not both: when the file sets only `top_p`, a `temperature` from the client
is removed so the file's choice stands, and when it sets both, `top_p` is
switched off. Which of these applies follows the route the request actually
takes, including the one Maximal picks for server tools.
- `TEMPLATE`, `ADAPTER`, `min_p`, `repeat_penalty`, `repeat_last_n` and
  `draft_num_predict` are switched off for every Copilot model.

A sampling setting a model refuses is learned. When Copilot answers a
Modelfile request with a `400` that names a sampling setting the file
applied (`temperature`, `top_p`, `top_k`, `seed` or `stop`), Maximal sends
the request once more without it. If that works and the error said the
setting isn't taken at all (`not supported`, `unsupported`, `not allowed`,
`unrecognized`, `unknown parameter`, `unknown field` or `extra inputs`), the
model is remembered to refuse it, and it is switched off for that model
until Copilot's model list is fetched again or Maximal restarts. An error
about the value instead (such as a `temperature` out of the model's range)
is retried the same way but not learned: the next request sends the setting
again, and a `warn` file's header says `<model> rejected <setting> as sent;
sent without it`. If the retry fails, the first error is returned. A field
the client sent on its own is never dropped or learned, and an error that
names none of the file's settings isn't retried.

`on_unsupported` says what happens when a setting is switched off or
`num_predict` is cut:

| Value | The request | The client | The log |
| --- | --- | --- | --- |
| `drop` | Sent without it. | Nothing. | Nothing (the file's status still lists it). |
| `warn` (default) | Sent without it. | A `Maximal-Modelfile-Warning` response header saying what changed (a refusal learned partway through a streamed server-tool request is logged only, as the headers have gone). | Once, when it starts. |
| `error` | Not sent. | `400`: `Modelfile "<name>" (<file name>) can't be applied as written to <model> on <route>: <what>. Remove those settings, or set PARAMETER on_unsupported to warn or drop.` A refusal from the model is returned as it is, without a retry. | Once, when it starts. |

## How a request is served

Maximal checks Modelfiles before `modelMappings` on every root inference route
(`/v1/messages`, `/v1/messages/count_tokens`, `/responses` and
`/chat/completions`). A request for the name goes to the `FROM` model, and
usage is recorded under that model.

A file's own name never replaces a real model. If it is any model id in the
catalog (including Copilot's `-high`, `-xhigh` and `-1m` variant ids, which the
lists hide), the file is in conflict, requests for that id go to the real
model, and requests for the file's aliases get a `400` that says to rename the
file. Until Copilot's model list has loaded, a request for a file's own name
is passed through unchanged, as the name may be a real model id. An `ALIAS` may be a real model id: requests for that id, in Copilot's
form or the dash-date form, get the file's `FROM` and settings instead of the
real model. If that alias is in conflict, those requests get a `400`; the real
model isn't served in its place, and it is left out of the model lists. The
same goes for Claude Code's Haiku and Sonnet names: when one maps to a model
an `ALIAS` claims, the request gets the Modelfile.

When a request names a Modelfile that sets `reasoning_effort`, that effort
replaces the one the client sent: clients often send an effort on every
request, and the Modelfile is the setting the request asked for by name. How
it is sent depends on how the request reaches Copilot:

- `/responses` and `/chat/completions`: the Modelfile's effort replaces the
  client's, moved to the nearest level the `FROM` model lists. When the model
  lists no levels, the Modelfile's level replaces an effort the client sent,
  and none is added when the client sent none.
- `/v1/messages` to a model on the native Messages API (Claude): the effort is
  the Modelfile's, else the client's, else the per-model setting
  (`modelReasoningEfforts`), else `medium`. `none` and `minimal` become `low`,
  then the effort moves to the nearest level the model lists. When the model
  has no adaptive thinking, the client turned thinking off
  (`thinking.type: "disabled"`), or `tool_choice` forces a tool (`any` or
  `tool`), Maximal adds no effort: an effort the client sent is replaced by
  the Modelfile's (`none` and `minimal` become `low`, then the nearest listed
  level), and none is added when the client sent none.
- `/v1/messages` to a model served through Responses (GPT): the same order,
  moved to the nearest level the model lists (as is when it lists none);
  `none` and `minimal` stay when the model lists them.
- `/v1/messages` to a model served only through chat completions: no effort is
  sent, so the Modelfile's is dropped.

When the model lists no levels, `max` goes as it is to `/v1/messages` and
`/responses`, which take it, and as `xhigh` to `/chat/completions`, whose
levels stop there.

## Context window

`num_ctx` asks for a context window of at least that many tokens. Maximal
takes the window from Copilot's catalog: the lower of the model's context
window and its prompt limit, since Copilot rejects a longer prompt even when
the listed window is larger. A model that lists a 1,000,000-token window
often takes a shorter prompt, so `num_ctx 1m` can be refused where a slightly
smaller `num_ctx` is served. It serves the request with:

- the `FROM` model, when its window is large enough;
- otherwise the smallest long-context variant of it in the catalog that is
  large enough (`<FROM>-1m`, `<FROM>-1m-internal`, which the model lists
  hide), counting only chat variants that serve the route; on a tie,
  `-1m-internal`.

When a window it needs isn't in the catalog (the `FROM` model's, which is
always looked for, or a variant's when nothing known is large enough), Maximal
fetches Copilot's model list again (at most once a minute). If a Claude
model's window is still missing and an Anthropic key is set in Maximal
(`anthropicApiKey` in its config, or its `secrets/anthropic` file), it asks
Anthropic's Models API (`max_input_tokens`) with that key, which gives the
model's own window: Copilot may serve less under that id. Only a key set in
Maximal is used: an `ANTHROPIC_API_KEY` inherited from the environment
Maximal started in never is, and without a key set in Maximal nothing is
sent. An id it gets no answer for
isn't asked about again for ten minutes. When the `FROM` model's window stays
unknown but a variant's known window is large enough, the variant serves the
request.

`/v1/messages/count_tokens` counts against the `FROM` model even when a
variant serves the requests.

A request Maximal can't serve that way gets a `400` that says why:

- `Modelfile "<name>" (<file name>) asks for a 2,000,000-token context window,
  but "<from>" has at most 1,000,000 tokens.`
- `Modelfile "<name>" (<file name>) asks for a 1,000,000-token context window,
  but neither Copilot nor the model's provider says how large the context
  window of "<model id>" is.` (naming each model whose window is missing)

A smaller `num_ctx` than the model's window is what the model lists show, so a
client that compacts by the listed window compacts sooner. Maximal doesn't
trim a request to it.

Copilot variant picking (the `-high`, `-xhigh` and `-1m` ids Maximal otherwise
chooses from the effort and the 1M-context beta) is skipped for a Modelfile
name: the file names the model outright.

## Model lists

`GET /models` lists a Modelfile as a copy of the model that serves it (its
`FROM` model, or the long-context variant `num_ctx` needs) under the new name,
in the OpenAI, Anthropic and Codex shapes, with `num_ctx`, when set, as its
context window. Each of its names is listed: the file name and every
`ALIAS`. A file is listed when it is `active` (see Status). An `ALIAS` that
is a real model id doesn't add a row: it replaces that model's row (and
Codex's entry for it), which keeps the model's display name. When that alias
can't be used, or Codex can't drive its `FROM`, the real model is left out of
that list. An alias that is a hidden variant id isn't listed.
Listing doesn't check which endpoints the `FROM` model serves: an alias of a
model that serves only `/chat/completions` is listed, and a `/responses`
request for it gets a `400`. Codex's list holds only aliases of models Codex
can drive, so a file whose `FROM` is a variant id is in the OpenAI and
Anthropic lists but not Codex's. Codex's entry takes the `FROM` model's catalog
entry and sets its default reasoning level to the Modelfile's effort and its
context window to `num_ctx`.

In the OpenAI and Anthropic shapes, every row a Modelfile serves has one extra
field, `modelfile`, which tells it from a real model:

```json
"modelfile": { "name": "opus-high", "from": "claude-opus-5.5", "aliases": ["claude-opus-5.5"] }
```

`name` is the file's own name, `from` its `FROM`, and `aliases` its `ALIAS`
names (`[]` when it has none). The file-name row, each `ALIAS` row, and an
`ALIAS` row that replaces a real model's row all carry it, and it names the
file in each case, not the name that row is listed under. A real model's row
has no `modelfile` field. Every other field of a row is the same with or
without it. Codex's `models` catalog entries have no `modelfile` field, since
Codex parses that catalog strictly; the OpenAI-shaped `data` list sent
alongside it does.

## Status

Every file in the folder has a status:

| Status | Meaning | A request for its name |
| --- | --- | --- |
| `active` | It is served. Its status also lists the settings switched off for its model, and its `on_unsupported`. | Served. |
| `invalid` | It doesn't parse (a bad instruction, missing or repeated `FROM`, a `FROM` file path, an unknown effort level, a bad `num_ctx`), or it can't be read (`the file can't be read (EACCES)`). | `400`: `Modelfile "<name>" (<file name>) can't be used: <message> (line <n>).` |
| `conflict` | Another file gives the same name, or its name is a real model id. | Two files: `400`: `Modelfile name "<name>" is claimed by <file> and <file>, so none of them is used. Rename or remove all but one.` A real model id: the real model. |
| `unavailable` | Its `FROM` isn't in the catalog or isn't a chat model, or its `num_ctx` is too large or can't be checked. | `400` saying why (see Context window). |

A file that isn't `active` isn't listed. A request for an alias whose `FROM`
lacks the route's endpoint also gets a `400`:
`Modelfile "<name>" (<file name>) targets unavailable model "<from>".`

Statuses are worked out again as soon as a file is added, changed or
removed, Copilot's model list is fetched again, or a provider reports a
context window. Maximal logs each change
once: a warning when a file stops being usable or the reason changes
(`Modelfile <path>: <reason>.`), and `Modelfile <path> is usable again.` when
it recovers. A file that is usable when first seen isn't logged. Before the
model list has loaded, a file whose `FROM` can't be checked yet isn't logged;
a file that doesn't parse or clashes with another is. Each warning is also a
`modelfile-problem` notification (see *Notifying the user* in
[architecture.md](architecture.md)); a click opens that file's dialog in
Settings → Models.

## Managing Modelfiles

Settings → Models has a Modelfiles section, laid out like Connectors: a table
of every file in the folder (disabled ones last) with its name, `FROM` and
status, and a mark on an active file whose model can't take some of its
settings. Opening a file shows it in a dialog: an on/off switch, its status
and why it isn't active, the settings switched off for its model, its names
(file name and `ALIAS` lines), `FROM`, `on_unsupported` and path, and the
file as written. The switch moves the file out of or into
`models/disabled/`; when Maximal refuses, its message shows in the dialog.
A file and its twin of the same name in `models/disabled/` get a row each,
and each row opens its own file. While the Models tab is shown, the table
and an open dialog follow the folder as it changes; on coming back to the
tab, the section reads the folder again. The folder's
path sits above the table with a button that shows it in the file manager
(in a browser, a Copy button instead). Files are written in an editor; the
section has none.

Write files with any editor and drop them into the folder. Maximal's
Settings API (the same API the Settings screen uses) reads the folder and
turns files off and on; it never writes a Modelfile:

- `GET /settings/api/modelfiles?name=<glob>` lists every Modelfile whose
  name matches (`*` and `?`; default `*`): its text, its status, reason,
  warnings, `on_unsupported`, `FROM` and `ALIAS` names, and whether it is
  disabled, plus the folder.
- `PUT /settings/api/modelfiles/<name>` with `{ "enabled": false }` moves the
  file into `models/disabled/`, and `true` moves it back (`404` when there is
  no file with exactly that name). The reply is the file's new entry. It
  never replaces another file: a move onto a file of the same name (ignoring
  case) already in the other folder, or one that appears there while it
  moves, gets a `409` and nothing changes. So `{ "enabled": true }` for a file
  in `models/` that also has a same-name copy in `models/disabled/` answers
  `409` (two files share the name), not `200`. A `models/disabled` that
  exists but isn't a folder also gets a `409`.

Both take the same API key as the rest of the Settings API when Maximal
enforces keys. Every move made through the API, every file added, changed
or removed in `models/` itself, and every change to a file's status (for
example when the model catalog changes) is also sent as a
`modelfiles.changed` event on `/settings/api/events`. Files edited by hand
inside `models/disabled/` aren't watched; they show up in the next list.

An agent connected to Maximal's `maximal` MCP server (registered for Claude
Code and Claude Desktop while their integration is on and, for Claude
Desktop or while API keys are enforced, while the app has its own key) can
call the `maximal_api` tool for a description of this API, with JSON
Schemas, and then call it with its own HTTP tool. It has its own App
Permissions row (Settings → Integrations → Connectors → Maximal's own
tools), Allow by default: an app or connection that row Blocks, or a caller
whose API key Maximal doesn't recognize, doesn't get the tool. See
[`plugins.md`](plugins.md).
