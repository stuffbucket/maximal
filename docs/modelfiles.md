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
| `FROM <model id>` | The model to run. Required, exactly once. It must be a chat model in the Copilot catalog. Another Modelfile's name isn't allowed. |
| `PARAMETER reasoning_effort <level>` | Optional, at most once. The level is `none`, `minimal`, `low`, `medium`, `high` or `xhigh`. |

Anything else is an error that names it: `SYSTEM`, `MESSAGE`, `TEMPLATE`,
`ADAPTER`, `LICENSE` and `REQUIRES` "aren't supported yet", other parameters
"aren't supported yet", and unknown words "aren't Modelfile instructions".
Nothing is ignored silently.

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

Reasoning effort:

- `/responses` and `/chat/completions`: the Modelfile's effort replaces the
  client's, moved to the nearest level the model lists.
- `/v1/messages` to a Claude model: the effort is the Modelfile's, else the
  client's, else the per-model setting (`modelReasoningEfforts`), else
  `medium`. `none` and `minimal` become `low`, then the effort moves to the
  nearest level the model lists. Maximal sends it with adaptive thinking, for
  models that support it.
- `/v1/messages` to a model served through Responses (GPT): the same order,
  but `none` and `minimal` stay when the model lists them.

Copilot variant picking (the `-high`, `-xhigh` and `-1m` ids Maximal otherwise
chooses from the effort and the 1M-context beta) is skipped for a Modelfile
name: the file names the model outright.

## Model lists

`GET /models` lists a Modelfile as a copy of its `FROM` model under the new
name, in the OpenAI, Anthropic and Codex shapes. A file is listed exactly when
a request for it would work: its name is not a catalog model id and its `FROM`
is a chat model in the catalog. A file whose `FROM` is a variant id is in the
OpenAI and Anthropic lists but not Codex's. Codex's entry takes the `FROM`
model's catalog entry and sets its default reasoning level to the Modelfile's
effort.

## When something is wrong

- A file that can't be parsed (bad instruction, missing `FROM`, repeated
  `FROM`, unknown effort level) is skipped. Maximal logs the file, line and
  message once each time the file is saved, and loads the other files.
- A file whose `FROM` isn't an available chat model isn't listed, and a request
  for it gets a `400`: `Modelfile "<name>" (<file>) targets unavailable model
  "<from>".`
