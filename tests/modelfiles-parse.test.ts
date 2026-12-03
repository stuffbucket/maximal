import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

import { modelfileName, parseModelfile } from "~/lib/models/modelfiles"

const OLLAMA_FIXTURES = path.join(import.meta.dir, "fixtures/modelfiles/ollama")

const FILE = "/x/opus-high.Modelfile"

function failure(text: string) {
  const result = parseModelfile(FILE, text)
  if (result.ok) throw new Error("expected a parse failure")
  return result
}

describe("parseModelfile", () => {
  test("parses FROM and reasoning_effort", () => {
    expect(
      parseModelfile(
        FILE,
        "FROM claude-opus-5.5\nPARAMETER reasoning_effort high\n",
      ),
    ).toEqual({
      ok: true,
      modelfile: {
        name: "opus-high",
        from: "claude-opus-5.5",
        reasoningEffort: "high",
        file: FILE,
      },
    })
  })

  test("matches instructions case-insensitively and skips comments and blanks", () => {
    const result = parseModelfile(
      FILE,
      "# an alias\n\nfrom claude-opus-5.5\n  # indented comment\n\n",
    )
    expect(result).toEqual({
      ok: true,
      modelfile: { name: "opus-high", from: "claude-opus-5.5", file: FILE },
    })
    expect(result.ok && "reasoningEffort" in result.modelfile).toBe(false)
  })

  test("reads CRLF line endings and a leading BOM like LF", () => {
    const lf = parseModelfile(
      FILE,
      "FROM claude-opus-5.5\nPARAMETER reasoning_effort high\n",
    )
    const crlf = parseModelfile(
      FILE,
      "﻿FROM claude-opus-5.5\r\nPARAMETER reasoning_effort high\r\n",
    )
    expect(crlf).toEqual(lf)
    expect(crlf.ok).toBe(true)
  })

  test("requires FROM", () => {
    expect(parseModelfile(FILE, "# nothing here\n")).toEqual({
      ok: false,
      line: null,
      message: "FROM is required",
    })
  })

  test("rejects a second FROM on its line, naming the first", () => {
    expect(failure("FROM a\n# note\nFROM b\n")).toEqual({
      ok: false,
      line: 3,
      message: "FROM appears more than once (first on line 1)",
    })
  })

  test.each([
    "/Users/me/.ollama/models/blobs/sha256-00e1",
    "./llama.gguf",
    "../weights",
    "~/models/llama",
    String.raw`C:\models\llama`,
    "llama-3.2.gguf",
    "model.safetensors",
  ])("rejects a FROM file path: %s", (from) => {
    expect(failure(`FROM ${from}\n`)).toEqual({
      ok: false,
      line: 1,
      message: `FROM "${from}" is a file path; FROM names a Copilot model id`,
    })
  })

  test("rejects FROM without a model id", () => {
    expect(failure("FROM\n")).toEqual({
      ok: false,
      line: 1,
      message: "FROM needs a model id",
    })
  })

  test("rejects a PARAMETER without a name", () => {
    expect(failure("FROM a\nPARAMETER\n")).toEqual({
      ok: false,
      line: 2,
      message: "PARAMETER needs a name",
    })
  })

  test("accepts reasoning_effort max", () => {
    const result = parseModelfile(
      FILE,
      "FROM a\nPARAMETER reasoning_effort max\n",
    )
    expect(result.ok && result.modelfile.reasoningEffort).toBe("max")
  })

  test("rejects an unknown reasoning_effort level", () => {
    expect(failure("FROM a\nPARAMETER reasoning_effort huge\n")).toEqual({
      ok: false,
      line: 2,
      message:
        "reasoning_effort must be one of none, minimal, low, medium, high, xhigh, max",
    })
  })

  test("rejects reasoning_effort without a level", () => {
    expect(failure("FROM a\nPARAMETER reasoning_effort\n").message).toBe(
      "reasoning_effort must be one of none, minimal, low, medium, high, xhigh, max",
    )
  })

  test.each([
    ["4096", 4096],
    ["1000000", 1_000_000],
    ["200k", 200_000],
    ["200K", 200_000],
    ["1m", 1_000_000],
    ["1M", 1_000_000],
  ])("reads num_ctx %s as %d tokens", (value, tokens) => {
    const result = parseModelfile(FILE, `FROM a\nPARAMETER num_ctx ${value}\n`)
    expect(result.ok && result.modelfile.contextWindow).toBe(tokens)
  })

  test.each(["0", "-5", "1.5m", "lots", "", "1 m", "1g"])(
    "rejects num_ctx %p",
    (value) => {
      expect(failure(`FROM a\nPARAMETER num_ctx ${value}\n`)).toEqual({
        ok: false,
        line: 2,
        message:
          "num_ctx must be a whole number of tokens, such as 200000, 200k or 1m",
      })
    },
  )

  test("rejects num_ctx given twice", () => {
    expect(
      failure("FROM a\nPARAMETER num_ctx 1m\nPARAMETER num_ctx 200k\n"),
    ).toEqual({
      ok: false,
      line: 3,
      message: "num_ctx appears more than once",
    })
  })

  test("rejects reasoning_effort given twice", () => {
    expect(
      failure(
        "FROM a\nPARAMETER reasoning_effort low\nPARAMETER reasoning_effort high\n",
      ),
    ).toEqual({
      ok: false,
      line: 3,
      message: "reasoning_effort appears more than once",
    })
  })

  test("rejects an unknown instruction", () => {
    expect(failure("FROM a\nBANANA x\n")).toEqual({
      ok: false,
      line: 2,
      message: "BANANA isn't a Modelfile instruction",
    })
  })

  test("rejects a file name that isn't a valid Modelfile name", () => {
    expect(parseModelfile("/x/notes.txt", "FROM a\n")).toEqual({
      ok: false,
      line: null,
      message: "notes.txt isn't a valid Modelfile name",
    })
  })
})

describe("ALIAS", () => {
  test("adds names, in order, including real model ids", () => {
    const result = parseModelfile(
      FILE,
      "FROM claude-opus-5.5\nALIAS claude-opus-5.5\nalias gpt-4o\nALIAS openai/gpt-4o\nALIAS llama3.2:latest\n",
    )
    expect(result.ok && result.modelfile.aliases).toEqual([
      "claude-opus-5.5",
      "gpt-4o",
      "openai/gpt-4o",
      "llama3.2:latest",
    ])
  })

  test("leaves aliases out when there are none", () => {
    const result = parseModelfile(FILE, "FROM a\n")
    expect(result.ok && "aliases" in result.modelfile).toBe(false)
  })

  test("rejects ALIAS without a name", () => {
    expect(failure("FROM a\nALIAS\n")).toEqual({
      ok: false,
      line: 2,
      message: "ALIAS needs a name",
    })
  })

  test.each([
    "two words",
    "-dash-first",
    "has space",
    "a".repeat(129),
    "semi;colon",
  ])("rejects an ALIAS that isn't a model name: %p", (alias) => {
    expect(failure(`FROM a\nALIAS ${alias}\n`).message).toBe(
      `ALIAS "${alias}" isn't a valid model name`,
    )
  })

  test("rejects an ALIAS given twice", () => {
    expect(failure("FROM a\nALIAS x\nALIAS x\n")).toMatchObject({
      ok: false,
      line: 3,
      message: 'ALIAS "x" appears more than once',
    })
  })

  test("a file that doesn't parse still reports the aliases it claims", () => {
    expect(
      failure(
        "FROM a\nALIAS claude-opus-5.5\nPARAMETER reasoning_efort high\nALIAS later\n",
      ),
    ).toEqual({
      ok: false,
      line: 3,
      message: "PARAMETER reasoning_efort isn't a Modelfile parameter",
      aliases: ["claude-opus-5.5", "later"],
    })
  })

  test("rejects an ALIAS that repeats the file's name", () => {
    expect(failure("FROM a\nALIAS opus-high\n")).toMatchObject({
      ok: false,
      line: 2,
      message: 'ALIAS "opus-high" is already this file\'s name',
    })
  })
})

describe("Modelfiles written for Ollama", () => {
  test("reads Ollama's Mario example", () => {
    const file = path.join(OLLAMA_FIXTURES, "mario.Modelfile")
    const result = parseModelfile(file, readFileSync(file, "utf8"))
    expect(result).toEqual({
      ok: true,
      modelfile: {
        name: "mario",
        from: "llama3.2",
        contextWindow: 4096,
        options: { temperature: 1 },
        system: "You are Mario from super mario bros, acting as an assistant.",
        file,
      },
    })
  })

  test("names the weights path in an `ollama show` export", () => {
    const file = path.join(OLLAMA_FIXTURES, "llama3.2-show.Modelfile")
    expect(parseModelfile(file, readFileSync(file, "utf8"))).toEqual({
      ok: false,
      line: 4,
      message:
        'FROM "/Users/pdevine/.ollama/models/blobs/sha256-00e1317cbf74d901080d7100f57580ba8dd8de57203072dc6f668324ba545f29" is a file path; FROM names a Copilot model id',
    })
  })
})

describe("modelfileName", () => {
  test.each([
    ["/d/opus-high.Modelfile", "opus-high"],
    ["/d/a.b_c-1.MODELFILE", "a.b_c-1"],
    ["/d/-x.Modelfile", null],
    ["/d/notes.txt", null],
    ["/d/.Modelfile", null],
  ])("%s -> %p", (file, expected) => {
    expect(modelfileName(file)).toBe(expected)
  })

  test("accepts an 80-character name and rejects an 81-character one", () => {
    expect(modelfileName(`/d/${"a".repeat(80)}.Modelfile`)).toBe("a".repeat(80))
    expect(modelfileName(`/d/${"a".repeat(81)}.Modelfile`)).toBeNull()
  })
})

describe("the rest of Ollama's grammar", () => {
  test("reads every instruction and parameter", () => {
    const text = [
      "FROM claude-opus-5.5",
      'SYSTEM """You are terse.',
      'Answer in one line."""',
      'TEMPLATE """{{ .Prompt }}"""',
      "MESSAGE user Is the sky blue?",
      'MESSAGE assistant """Yes."""',
      "MESSAGE system Prefer metric units.",
      "PARAMETER temperature 0.7",
      "PARAMETER top_p 0.9",
      "PARAMETER top_k 40",
      "PARAMETER min_p 0.05",
      "PARAMETER seed 42",
      'PARAMETER stop "<|eot_id|>"',
      "PARAMETER stop END",
      "PARAMETER num_predict 512",
      "PARAMETER repeat_penalty 1.1",
      "PARAMETER repeat_last_n 64",
      "PARAMETER draft_num_predict 8",
      "ADAPTER ./lora.gguf",
      "LICENSE MIT",
      'LICENSE """Second part"""',
      "REQUIRES 0.40.0",
      "CAPABILITY tools",
    ].join("\n")
    const result = parseModelfile(FILE, text)
    if (!result.ok) throw new Error(result.message)
    expect(result.modelfile).toMatchObject({
      system: "You are terse.\nAnswer in one line.",
      template: "{{ .Prompt }}",
      messages: [
        { role: "user", content: "Is the sky blue?" },
        { role: "assistant", content: "Yes." },
        { role: "system", content: "Prefer metric units." },
      ],
      options: {
        temperature: 0.7,
        top_p: 0.9,
        top_k: 40,
        min_p: 0.05,
        seed: 42,
        stop: ["<|eot_id|>", "END"],
        num_predict: 512,
        repeat_penalty: 1.1,
        repeat_last_n: 64,
        draft_num_predict: 8,
      },
      adapter: "./lora.gguf",
      license: "MIT\n\nSecond part",
      requires: "0.40.0",
      capabilities: ["tools"],
    })
  })

  test("num_predict -1 is Ollama's no limit: left unset", () => {
    const result = parseModelfile(FILE, "FROM a\nPARAMETER num_predict -1\n")
    expect(result.ok && result.modelfile.options).toBeUndefined()
  })

  test.each([
    ["temperature", "2.5", "temperature must be a number from 0 to 2"],
    ["top_p", "1.5", "top_p must be a number from 0 to 1"],
    ["min_p", "-0.1", "min_p must be a number from 0 to 1"],
    ["top_k", "0", "top_k must be a whole number of 1 or more"],
    ["top_k", "4.5", "top_k must be a whole number of 1 or more"],
    ["seed", "abc", "seed must be a whole number"],
    [
      "num_predict",
      "0",
      "num_predict must be a whole number of 1 or more, or -1 for no limit",
    ],
    ["repeat_penalty", "-1", "repeat_penalty must be a number of 0 or more"],
    [
      "repeat_last_n",
      "-2",
      "repeat_last_n must be a whole number of -1 or more",
    ],
    [
      "draft_num_predict",
      "-1",
      "draft_num_predict must be a whole number of 0 or more",
    ],
  ])("rejects %s %s", (parameter, value, message) => {
    expect(failure(`FROM a\nPARAMETER ${parameter} ${value}\n`)).toEqual({
      ok: false,
      line: 2,
      message,
    })
  })

  test("rejects a number parameter given twice", () => {
    expect(
      failure("FROM a\nPARAMETER temperature 1\nPARAMETER temperature 0\n")
        .message,
    ).toBe("temperature appears more than once")
  })

  test("rejects an unknown parameter", () => {
    expect(failure("FROM a\nPARAMETER mirostat 1\n").message).toBe(
      "PARAMETER mirostat isn't a Modelfile parameter",
    )
  })

  test("rejects a MESSAGE without a known role", () => {
    expect(failure("FROM a\nMESSAGE tool hi\n").message).toBe(
      "MESSAGE needs a role: system, user, assistant",
    )
  })

  test("rejects SYSTEM given twice", () => {
    expect(failure("FROM a\nSYSTEM a\nSYSTEM b\n")).toEqual({
      ok: false,
      line: 3,
      message: "SYSTEM appears more than once",
    })
  })

  test('rejects a """ that is never closed, on its first line', () => {
    expect(failure('FROM a\nSYSTEM """never\nclosed\n')).toEqual({
      ok: false,
      line: 2,
      message: 'SYSTEM\'s """ is never closed',
    })
  })
})

describe("on_unsupported", () => {
  test.each(["drop", "warn", "error"])("reads %s", (policy) => {
    const result = parseModelfile(
      FILE,
      `FROM a\nPARAMETER on_unsupported ${policy}\n`,
    )
    expect(result.ok && result.modelfile.onUnsupported).toBe(policy)
  })

  test("leaves it unset (warn) when the file doesn't say", () => {
    const result = parseModelfile(FILE, "FROM a\n")
    expect(result.ok && "onUnsupported" in result.modelfile).toBe(false)
  })

  test("rejects another value", () => {
    expect(failure("FROM a\nPARAMETER on_unsupported ignore\n").message).toBe(
      "on_unsupported must be one of drop, warn, error",
    )
  })
})

describe("parser edge cases from review", () => {
  test("num_predict -1 then a value is still a repeat", () => {
    expect(
      failure("FROM a\nPARAMETER num_predict -1\nPARAMETER num_predict 100\n")
        .message,
    ).toBe("num_predict appears more than once")
  })

  test('text after a closing """ is an error', () => {
    expect(failure('FROM a\nSYSTEM """hi""" there\n')).toEqual({
      ok: false,
      line: 2,
      message: 'SYSTEM has text after its closing """',
    })
  })
})
