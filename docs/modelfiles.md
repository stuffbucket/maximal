# Modelfiles

A Modelfile gives a model a name of your own. Save `fast-review.Modelfile` in
Maximal's `models` folder and every client can ask for `fast-review`: Maximal
sends the request to the model the file names, with the reasoning effort the
file sets. The format follows [Ollama's Modelfile](https://github.com/ollama/ollama/blob/main/docs/modelfile.md),
with two instructions.

## Where files go

Put them in `<app dir>/models`, next to `config.json`. The app dir is:

| Platform | App dir |
| --- | --- |
| macOS, Linux | `~/.local/share/maximal` |
| Windows | `%APPDATA%\maximal` |
| Any | `COPILOT_API_HOME`, when set |

The folder isn't created for you. Maximal notices a new, changed or removed
file without a restart (it looks at the folder at most once a second).

## Naming a file

The model name is the file name without `.Modelfile`, which is
case-insensitive. A name starts with a letter or digit, then letters, digits,
`_`, `.` or `-`, up to 80 characters in all. Names are case-sensitive in
requests. A file that isn't named this way is skipped without a warning. If
two files give the same name, the first by file name wins.

## The format

One instruction per line. Instructions are case-insensitive, a line starting
with `#` is a comment, and blank lines are ignored.

| Instruction | Meaning |
| --- | --- |
| `FROM <model id>` | The model to run. Required, exactly once. It must be a chat model in the Copilot catalog, by its Copilot id (`claude-opus-4.7`) or the dash-date form Maximal's Anthropic model list shows (`claude-opus-4-7-20260301`). Another Modelfile's name isn't allowed. |
| `PARAMETER reasoning_effort <level>` | Optional, at most once. The level is `none`, `minimal`, `low`, `medium`, `high` or `xhigh`. |

Anything else is an error that names it. For `SYSTEM`, `MESSAGE`, `TEMPLATE`,
`ADAPTER`, `LICENSE` and `REQUIRES` the message is `<INSTRUCTION> isn't
supported yet`; for another parameter, `PARAMETER <name> isn't supported yet`;
for any other word, `<WORD> isn't a Modelfile instruction`. Nothing is ignored
silently.

```
# fast-review.Modelfile
FROM gpt-5.4
PARAMETER reasoning_effort low
```

## How a request is served

Maximal checks Modelfiles before `modelMappings` on every root inference route
(`/v1/messages`, `/v1/messages/count_tokens`, `/responses` and
`/chat/completions`). A request for the name goes to the `FROM` model, and
usage is recorded under that model.

A Modelfile never shadows a real model. If its name is any model id in the
catalog (including Copilot's `-high`, `-xhigh` and `-1m` variant ids, which the
lists hide), the file is ignored and Maximal logs one warning for it.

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

Copilot variant picking (the `-high`, `-xhigh` and `-1m` ids Maximal otherwise
chooses from the effort and the 1M-context beta) is skipped for a Modelfile
name: the file names the model outright.

## Model lists

`GET /models` lists a Modelfile as a copy of its `FROM` model under the new
name, in the OpenAI, Anthropic and Codex shapes. A file is listed when its name
is not a catalog model id and its `FROM` is a chat model in the catalog.
Listing doesn't check which endpoints the `FROM` model serves: an alias of a
model that serves only `/chat/completions` is listed, and a `/responses`
request for it gets a `400`. Codex's list holds only aliases of models Codex
can drive, so a file whose `FROM` is a variant id is in the OpenAI and
Anthropic lists but not Codex's. Codex's entry takes the `FROM` model's catalog
entry and sets its default reasoning level to the Modelfile's effort.

## When something is wrong

- A file that can't be parsed (bad instruction, missing `FROM`, repeated
  `FROM`, unknown effort level) is skipped. Maximal logs the file, line and
  message once each time the file is saved, and loads the other files.
- A file whose `FROM` isn't in the catalog, or isn't a chat model, isn't
  listed. Maximal logs it once each time the file is saved, with the reason:
  `Modelfile <path>: FROM "<from>" isn't in the model catalog.` or
  `Modelfile <path>: FROM "<from>" isn't a chat model.` A request for it, or
  for an alias whose `FROM` lacks the route's endpoint, gets a `400`:
  `Modelfile "<name>" (<file name>) targets unavailable model "<from>".`
- A file whose name is a catalog model id is ignored, with one warning per
  name (see above).
