/**
 * The Modelfile parser: Ollama's Modelfile grammar plus Maximal's `ALIAS`
 * and `PARAMETER reasoning_effort`. Parsing only checks the file; which
 * settings a provider can use is decided where requests are built.
 */

export type ModelfileEffort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"

/** What to do when a setting can't be applied to the model serving a
 *  request: remove it quietly, remove it and say so, or refuse the request. */
export type ModelfilePolicy = "drop" | "warn" | "error"

/** A `MESSAGE` turn. */
export interface ModelfileMessage {
  role: "system" | "user" | "assistant"
  content: string
}

/** Ollama's sampling and generation parameters, as the file sets them. */
export interface ModelfileOptions {
  temperature?: number
  top_p?: number
  top_k?: number
  min_p?: number
  seed?: number
  stop?: Array<string>
  /** Output token limit; Ollama's `-1` ("no limit") leaves it unset. */
  num_predict?: number
  repeat_penalty?: number
  repeat_last_n?: number
  draft_num_predict?: number
}

/** A parsed `<name>.Modelfile`: `name` is an alias for the real model `from`. */
export interface Modelfile {
  name: string
  from: string
  /** More names it answers to (`ALIAS`), which may be real model ids. */
  aliases?: Array<string>
  reasoningEffort?: ModelfileEffort
  /** The context window `num_ctx` asks for, in tokens. */
  contextWindow?: number
  /** `on_unsupported`; `warn` when unset. */
  onUnsupported?: ModelfilePolicy
  options?: ModelfileOptions
  system?: string
  messages?: Array<ModelfileMessage>
  template?: string
  adapter?: string
  license?: string
  requires?: string
  capabilities?: Array<string>
  file: string
}

export type ParseResult =
  | { ok: true; modelfile: Modelfile }
  | {
      ok: false
      line: number | null
      message: string
      /** The names its `ALIAS` lines claim, even though it doesn't parse: a
       *  broken file still claims them, so it clashes and blocks them. */
      aliases?: Array<string>
    }

const EFFORTS: ReadonlyArray<ModelfileEffort> = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

const MODELFILE_NAME = /^([A-Z0-9][\w.-]{0,79})\.modelfile$/i

/** A name a client can send: what model ids look like, including
 *  `provider/model` and Ollama's `model:tag`. */
const ALIAS_NAME = /^[A-Z0-9][\w.:/-]{0,127}$/i

function baseName(file: string): string {
  return file.split(/[\\/]/).pop() ?? file
}

/** The alias name of `file`, or null when it isn't `<valid name>.modelfile`. */
export function modelfileName(file: string): string | null {
  return MODELFILE_NAME.exec(baseName(file))?.[1] ?? null
}

/** One instruction: its 1-based first line, its word, and the rest of it
 *  (a quoted value may span lines). */
interface Instruction {
  line: number
  word: string
  rest: string
}

const TRIPLE = '"""'
const QUOTE = '"'

/** `rest` split into its first word and the rest. */
function splitFirst(rest: string): [string, string] {
  const text = rest.trimStart()
  const space = text.search(/\s/)
  return space === -1 ?
      [text, ""]
    : [text.slice(0, space), text.slice(space).trimStart()]
}

/** The quote an instruction's first line opens and leaves open: a `"""`
 *  anywhere in it, or a `"` that starts its value without ending it. As in
 *  Ollama, a `"` value then runs to the first line that ends with `"`. */
function openQuote(word: string, rest: string): string | null {
  const opens = rest.indexOf(TRIPLE)
  if (opens !== -1) {
    return rest.includes(TRIPLE, opens + TRIPLE.length) ? null : TRIPLE
  }
  // A PARAMETER's value follows its name, and a MESSAGE's its role.
  const value =
    word === "PARAMETER" || word === "MESSAGE" ? splitFirst(rest)[1] : rest
  const open =
    value.startsWith(QUOTE) && (value.length === 1 || !value.endsWith(QUOTE))
  return open ? QUOTE : null
}

/** Whether `line` closes a value opened with `quote`. */
function closesQuote(quote: string, line: string): boolean {
  return quote === TRIPLE ?
      line.includes(TRIPLE)
    : line.trimEnd().endsWith(QUOTE)
}

/** Splits `text` into instructions, joining quoted values that span lines.
 *  On failure, `before` holds the instructions read before the bad one. */
function instructionsOf(
  lines: ReadonlyArray<string>,
):
  | Array<Instruction>
  | { line: number; message: string; before: Array<Instruction> } {
  const out: Array<Instruction> = []
  for (let index = 0; index < lines.length; index += 1) {
    const raw = (lines[index] ?? "").trim()
    if (raw === "" || raw.startsWith("#")) continue
    const space = raw.search(/\s/)
    const word = (space === -1 ? raw : raw.slice(0, space)).toUpperCase()
    let rest = space === -1 ? "" : raw.slice(space).trim()
    const line = index + 1
    const quote = openQuote(word, rest)
    if (quote !== null) {
      // A quoted value that continues on the following lines.
      const parts = [rest]
      let closed = false
      while (index + 1 < lines.length) {
        index += 1
        const next = lines[index] ?? ""
        parts.push(next)
        if (closesQuote(quote, next)) {
          closed = true
          break
        }
      }
      if (!closed) {
        return {
          line,
          message: `${word}'s ${quote} is never closed`,
          before: out,
        }
      }
      rest = parts.join("\n")
    }
    const closes = rest.lastIndexOf(TRIPLE)
    if (
      closes !== -1
      && rest.indexOf(TRIPLE) !== closes
      && rest.slice(closes + TRIPLE.length).trim() !== ""
    ) {
      return {
        line,
        message: `${word} has text after its closing """`,
        before: out,
      }
    }
    out.push({ line, word, rest })
  }
  return out
}

/** The quote around all of `text`, if any. */
function quoteAround(text: string): string | null {
  if (text.length >= 6 && text.startsWith(TRIPLE) && text.endsWith(TRIPLE)) {
    return TRIPLE
  }
  if (text.length >= 2 && text.startsWith(QUOTE) && text.endsWith(QUOTE)) {
    return QUOTE
  }
  return null
}

/** A value without its `"""` or `"` quotes, and without the line break
 *  just inside each quote. A backslash is kept as written: like Ollama,
 *  Modelfiles have no escapes. */
function unquote(value: string): string {
  const text = value.trim()
  const quote = quoteAround(text)
  if (quote === null) return text
  return text
    .slice(quote.length, -quote.length)
    .replace(/^\r?\n/, "")
    .replace(/\r?\n$/, "")
}

interface Draft {
  /** The file's own name. */
  name: string
  aliases: Array<string>
  from?: string
  fromLine?: number
  reasoningEffort?: ModelfileEffort
  contextWindow?: number
  onUnsupported?: ModelfilePolicy
  options: ModelfileOptions
  /** Every parameter set so far, including a `num_predict -1` that leaves
   *  nothing stored. */
  seen: Set<string>
  system?: string
  messages: Array<ModelfileMessage>
  template?: string
  adapter?: string
  license: Array<string>
  requires?: string
  capabilities: Array<string>
}

/** `num_ctx` in tokens: a whole number, optionally with `k` (thousand) or
 *  `m` (million). */
const CONTEXT_WINDOW = /^([1-9]\d*)([km]?)$/i

const CONTEXT_UNITS: Readonly<Record<string, number>> = {
  "": 1,
  k: 1000,
  m: 1_000_000,
}

function parseContextWindow(value: string): number | undefined {
  const match = CONTEXT_WINDOW.exec(value)
  if (!match) return undefined
  const [, digits = "", unit = ""] = match
  const tokens = Number(digits) * (CONTEXT_UNITS[unit.toLowerCase()] ?? 1)
  return Number.isSafeInteger(tokens) ? tokens : undefined
}

function isEffort(value: string): value is ModelfileEffort {
  return (EFFORTS as ReadonlyArray<string>).includes(value)
}

type NumberParameter = Exclude<keyof ModelfileOptions, "stop">

/** How each numeric parameter is checked: whole numbers or any, and range. */
const NUMBER_RULES: Readonly<
  Record<
    NumberParameter,
    { integer: boolean; min: number; max?: number; hint: string }
  >
> = {
  temperature: { integer: false, min: 0, max: 2, hint: "a number from 0 to 2" },
  top_p: { integer: false, min: 0, max: 1, hint: "a number from 0 to 1" },
  min_p: { integer: false, min: 0, max: 1, hint: "a number from 0 to 1" },
  top_k: { integer: true, min: 1, hint: "a whole number of 1 or more" },
  seed: { integer: true, min: -2_147_483_648, hint: "a whole number" },
  num_predict: {
    integer: true,
    min: -1,
    hint: "a whole number of 1 or more, or -1 for no limit",
  },
  repeat_penalty: { integer: false, min: 0, hint: "a number of 0 or more" },
  repeat_last_n: {
    integer: true,
    min: -1,
    hint: "a whole number of -1 or more",
  },
  draft_num_predict: {
    integer: true,
    min: 0,
    hint: "a whole number of 0 or more",
  },
}

function isNumberParameter(name: string): name is NumberParameter {
  return Object.hasOwn(NUMBER_RULES, name)
}

function applyNumber(
  draft: Draft,
  parameter: NumberParameter,
  value: string,
): string | null {
  const rule = NUMBER_RULES[parameter]
  const number = Number(value)
  const valid =
    value !== ""
    && Number.isFinite(number)
    && (!rule.integer || Number.isInteger(number))
    && number >= rule.min
    && (rule.max === undefined || number <= rule.max)
    && (parameter !== "num_predict" || number !== 0)
  if (!valid) return `${parameter} must be ${rule.hint}`
  if (draft.seen.has(parameter)) return `${parameter} appears more than once`
  draft.seen.add(parameter)
  // Ollama's -1 means no limit: the same as leaving it out.
  if (parameter === "num_predict" && number === -1) return null
  draft.options[parameter] = number
  return null
}

function applyEffort(draft: Draft, level: string): string | null {
  if (!isEffort(level)) {
    return `reasoning_effort must be one of ${EFFORTS.join(", ")}`
  }
  if (draft.reasoningEffort !== undefined) {
    return "reasoning_effort appears more than once"
  }
  draft.reasoningEffort = level
  return null
}

const POLICIES: ReadonlyArray<ModelfilePolicy> = ["drop", "warn", "error"]

function applyPolicy(draft: Draft, value: string): string | null {
  if (!(POLICIES as ReadonlyArray<string>).includes(value)) {
    return `on_unsupported must be one of ${POLICIES.join(", ")}`
  }
  if (draft.onUnsupported !== undefined) {
    return "on_unsupported appears more than once"
  }
  draft.onUnsupported = value as ModelfilePolicy
  return null
}

function applyContextWindow(draft: Draft, value: string): string | null {
  const tokens = parseContextWindow(value)
  if (tokens === undefined) {
    return "num_ctx must be a whole number of tokens, such as 200000, 200k or 1m"
  }
  if (draft.contextWindow !== undefined) return "num_ctx appears more than once"
  draft.contextWindow = tokens
  return null
}

/** Applies one `PARAMETER` to `draft`; the error message, or null. */
function applyParameter(draft: Draft, rest: string): string | null {
  const [parameter, raw] = splitFirst(rest)
  if (parameter === "") return "PARAMETER needs a name"
  const value = unquote(raw)
  if (parameter === "reasoning_effort") return applyEffort(draft, value)
  if (parameter === "num_ctx") return applyContextWindow(draft, value)
  if (parameter === "on_unsupported") return applyPolicy(draft, value)
  if (parameter === "stop") {
    if (value === "") return "stop needs a value"
    draft.options.stop = [...(draft.options.stop ?? []), value]
    return null
  }
  if (isNumberParameter(parameter)) {
    return applyNumber(draft, parameter, value)
  }
  return `PARAMETER ${parameter} isn't a Modelfile parameter`
}

/** A `FROM` that names a file, as Ollama allows (weights, a GGUF, a blob in
 *  an `ollama show` export), rather than a model id. */
function isFilePath(from: string): boolean {
  return (
    /^(?:[/~\\]|\.{1,2}[/\\]|[A-Z]:[/\\])/i.test(from)
    || /\.(?:gguf|safetensors|bin)$/i.test(from)
  )
}

function applyFrom(draft: Draft, rest: string, line: number): string | null {
  if (draft.from !== undefined) {
    return `FROM appears more than once (first on line ${draft.fromLine})`
  }
  const from = unquote(rest)
  if (from === "") return "FROM needs a model id"
  if (isFilePath(from)) {
    return `FROM "${from}" is a file path; FROM names a Copilot model id`
  }
  draft.from = from
  draft.fromLine = line
  return null
}

function applyAlias(draft: Draft, rest: string): string | null {
  const alias = unquote(rest)
  if (alias === "") return "ALIAS needs a name"
  if (!ALIAS_NAME.test(alias)) {
    return `ALIAS "${alias}" isn't a valid model name`
  }
  if (alias === draft.name) {
    return `ALIAS "${alias}" is already this file's name`
  }
  if (draft.aliases.includes(alias)) {
    return `ALIAS "${alias}" appears more than once`
  }
  draft.aliases.push(alias)
  return null
}

const ROLES: ReadonlyArray<ModelfileMessage["role"]> = [
  "system",
  "user",
  "assistant",
]

function applyMessage(draft: Draft, rest: string): string | null {
  const [role, raw] = splitFirst(rest)
  if (!(ROLES as ReadonlyArray<string>).includes(role)) {
    return `MESSAGE needs a role: ${ROLES.join(", ")}`
  }
  draft.messages.push({
    role: role as ModelfileMessage["role"],
    content: unquote(raw),
  })
  return null
}

type SingleText = "system" | "template" | "adapter" | "requires"

/** Sets a text instruction that may appear once. */
function applyOnce(
  draft: Draft,
  field: SingleText,
  rest: string,
): string | null {
  const instruction = field.toUpperCase()
  const value = unquote(rest)
  if (value === "") return `${instruction} needs a value`
  if (draft[field] !== undefined) return `${instruction} appears more than once`
  draft[field] = value
  return null
}

/** Applies one instruction to `draft`; the error message, or null. */
function applyInstruction(
  draft: Draft,
  instruction: Instruction,
): string | null {
  const { word, rest, line } = instruction
  switch (word) {
    case "FROM": {
      return applyFrom(draft, rest, line)
    }
    case "ALIAS": {
      return applyAlias(draft, rest)
    }
    case "PARAMETER": {
      return applyParameter(draft, rest)
    }
    case "MESSAGE": {
      return applyMessage(draft, rest)
    }
    case "SYSTEM":
    case "TEMPLATE":
    case "ADAPTER":
    case "REQUIRES": {
      return applyOnce(draft, word.toLowerCase() as SingleText, rest)
    }
    case "LICENSE": {
      draft.license.push(unquote(rest))
      return null
    }
    case "CAPABILITY": {
      const capability = unquote(rest)
      if (capability === "") return "CAPABILITY needs a value"
      draft.capabilities.push(capability)
      return null
    }
    default: {
      return `${word} isn't a Modelfile instruction`
    }
  }
}

/** Every name an `ALIAS` instruction gives that is a valid name. Reads
 *  instructions, not raw lines, so text inside a quoted value claims nothing. */
function aliasesIn(instructions: ReadonlyArray<Instruction>): Array<string> {
  const aliases: Array<string> = []
  for (const { word, rest } of instructions) {
    const alias = unquote(rest)
    if (word !== "ALIAS" || !ALIAS_NAME.test(alias)) continue
    if (!aliases.includes(alias)) aliases.push(alias)
  }
  return aliases
}

function fail(
  line: number | null,
  message: string,
  instructions: ReadonlyArray<Instruction>,
): ParseResult {
  const aliases = aliasesIn(instructions)
  return aliases.length > 0 ?
      { ok: false, line, message, aliases }
    : { ok: false, line, message }
}

function optional<K extends string, V>(
  key: K,
  value: V | undefined,
): Partial<Record<K, V>> {
  if (value === undefined) return {}
  if (Array.isArray(value) && value.length === 0) return {}
  return { [key]: value } as Partial<Record<K, V>>
}

function modelfileOf(draft: Draft, from: string, file: string): Modelfile {
  const options =
    Object.keys(draft.options).length > 0 ? draft.options : undefined
  return {
    name: draft.name,
    from,
    ...optional("aliases", draft.aliases),
    ...optional("reasoningEffort", draft.reasoningEffort),
    ...optional("contextWindow", draft.contextWindow),
    ...optional("onUnsupported", draft.onUnsupported),
    ...optional("options", options),
    ...optional("system", draft.system),
    ...optional("messages", draft.messages),
    ...optional("template", draft.template),
    ...optional("adapter", draft.adapter),
    ...optional(
      "license",
      draft.license.length > 0 ? draft.license.join("\n\n") : undefined,
    ),
    ...optional("requires", draft.requires),
    ...optional("capabilities", draft.capabilities),
    file,
  }
}

/** Parses the text of the Modelfile at `file`; the name comes from its basename. */
export function parseModelfile(file: string, text: string): ParseResult {
  const lines = text.replace(/^\ufeff/, "").split(/\r?\n/)
  const name = modelfileName(file)
  if (name === null) {
    return fail(null, `${baseName(file)} isn't a valid Modelfile name`, [])
  }

  const instructions = instructionsOf(lines)
  if (!Array.isArray(instructions)) {
    return fail(instructions.line, instructions.message, instructions.before)
  }
  const draft: Draft = {
    name,
    aliases: [],
    options: {},
    seen: new Set(),
    messages: [],
    license: [],
    capabilities: [],
  }
  for (const instruction of instructions) {
    const message = applyInstruction(draft, instruction)
    if (message !== null) return fail(instruction.line, message, instructions)
  }
  if (draft.from === undefined) {
    return fail(null, "FROM is required", instructions)
  }
  return { ok: true, modelfile: modelfileOf(draft, draft.from, file) }
}
