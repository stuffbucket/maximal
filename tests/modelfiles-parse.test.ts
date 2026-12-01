import { describe, expect, test } from "bun:test"

import { modelfileName, parseModelfile } from "~/lib/models/modelfiles"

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

  test("rejects a second FROM on its line", () => {
    expect(failure("FROM a\nFROM b\n")).toEqual({
      ok: false,
      line: 2,
      message: "FROM appears more than once",
    })
  })

  test("rejects FROM without a model id", () => {
    expect(failure("FROM\n")).toEqual({
      ok: false,
      line: 1,
      message: "FROM needs a model id",
    })
  })

  test.each([
    "SYSTEM",
    "MESSAGE",
    "TEMPLATE",
    "ADAPTER",
    "LICENSE",
    "REQUIRES",
  ])("rejects %s as not supported yet", (instruction) => {
    expect(failure(`FROM a\n${instruction.toLowerCase()} "hi"\n`)).toEqual({
      ok: false,
      line: 2,
      message: `${instruction} isn't supported yet`,
    })
  })

  test("rejects other parameters as not supported yet", () => {
    expect(failure("FROM a\nPARAMETER temperature 0.2\n")).toEqual({
      ok: false,
      line: 2,
      message: "PARAMETER temperature isn't supported yet",
    })
  })

  test("compares parameter names case-sensitively", () => {
    expect(failure("FROM a\nPARAMETER Reasoning_Effort high\n").message).toBe(
      "PARAMETER Reasoning_Effort isn't supported yet",
    )
  })

  test("rejects a PARAMETER without a name", () => {
    expect(failure("FROM a\nPARAMETER\n")).toEqual({
      ok: false,
      line: 2,
      message: "PARAMETER needs a name",
    })
  })

  test("rejects an unknown reasoning_effort level", () => {
    expect(failure("FROM a\nPARAMETER reasoning_effort max\n")).toEqual({
      ok: false,
      line: 2,
      message:
        "reasoning_effort must be one of none, minimal, low, medium, high, xhigh",
    })
  })

  test("rejects reasoning_effort without a level", () => {
    expect(failure("FROM a\nPARAMETER reasoning_effort\n").message).toBe(
      "reasoning_effort must be one of none, minimal, low, medium, high, xhigh",
    )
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
