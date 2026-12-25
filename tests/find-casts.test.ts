import { afterEach, describe, expect, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const SCRIPT = resolve(import.meta.dir, "../scripts/find-casts.ts")
const directories: Array<string> = []

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

function runCheck(
  source: string,
  options: {
    args?: Array<string>
    baseline?: unknown
    baselineText?: string
    file?: string
  } = {},
): ReturnType<typeof Bun.spawnSync> {
  const directory = mkdtempSync(join(tmpdir(), "maximal-find-casts-"))
  directories.push(directory)
  mkdirSync(join(directory, "src"))
  mkdirSync(join(directory, "tests"))
  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "ESNext",
        noEmit: true,
        strict: true,
        target: "ESNext",
      },
      include: ["src/**/*", "tests/**/*"],
    }),
  )
  writeFileSync(join(directory, options.file ?? "src/input.ts"), source)
  if (options.baselineText !== undefined) {
    writeFileSync(join(directory, "baseline.json"), options.baselineText)
  } else if (options.baseline !== undefined) {
    writeFileSync(
      join(directory, "baseline.json"),
      JSON.stringify(options.baseline),
    )
  }

  return Bun.spawnSync({
    cmd: [
      process.execPath,
      SCRIPT,
      ...(options.args ?? ["--check"]),
      ...(options.baseline === undefined && options.baselineText === undefined ?
        []
      : ["--baseline", "baseline.json"]),
    ],
    cwd: directory,
    stderr: "pipe",
    stdout: "pipe",
  })
}

/** The baseline the most recent runCheck left on disk. */
const writtenBaseline = (): unknown =>
  JSON.parse(
    readFileSync(join(directories.at(-1) ?? "", "baseline.json"), "utf8"),
  )

const output = (bytes: Uint8Array | undefined): string =>
  new TextDecoder().decode(bytes)

const entry = (count: number) => [
  { category: "DOUBLE", count, file: "src/input.ts" },
]

describe("find-casts", () => {
  test("rejects an unexplained any-to-concrete assertion", () => {
    const result = runCheck(
      'const parsed = JSON.parse("{}") as { required: string }\nvoid parsed\n',
    )

    expect(result.exitCode).toBe(1)
    expect(output(result.stderr)).toContain(
      "1 unjustified any→concrete boundary cast",
    )
  })

  test("allows a defensive assertion with only optional unknown fields", () => {
    const result = runCheck(
      'const parsed = JSON.parse("{}") as { optional?: unknown }\nvoid parsed\n',
    )

    expect(result.exitCode).toBe(0)
    expect(output(result.stdout)).toContain("0 unjustified")
  })

  test("allows a nullable defensive assertion", () => {
    const result = runCheck(
      'const parsed = JSON.parse("{}") as { optional?: unknown } | null\nvoid parsed\n',
    )

    expect(result.exitCode).toBe(0)
    expect(output(result.stdout)).toContain("0 unjustified")
  })

  test("allows a defensive unknown-valued record assertion", () => {
    const result = runCheck(
      'const parsed = JSON.parse("{}") as Record<string, unknown>\nvoid parsed\n',
    )

    expect(result.exitCode).toBe(0)
    expect(output(result.stdout)).toContain("0 unjustified")
  })

  test("requires a reason when an any-to-concrete assertion is retained", () => {
    const result = runCheck(
      '// casts-keep: fixture models a trusted runtime contract\nconst parsed = JSON.parse("{}") as { required: string }\nvoid parsed\n',
    )

    expect(result.exitCode).toBe(0)
    expect(output(result.stdout)).toContain(
      "KEPT   src/input.ts:2  — fixture models a trusted runtime contract",
    )
  })

  test("does not gate assertions from unknown", () => {
    const result = runCheck(
      "const value: unknown = {}\nconst parsed = value as { required: string }\nvoid parsed\n",
    )

    expect(result.exitCode).toBe(0)
    expect(output(result.stdout)).toContain("0 unjustified")
  })

  test("honours a path-substring scope argument", () => {
    const source =
      'const parsed = JSON.parse("{}") as { required: string }\nvoid parsed\n'

    expect(runCheck(source).exitCode).toBe(1)
    expect(
      runCheck(source, { args: ["--check", "/elsewhere/"] }).exitCode,
    ).toBe(0)
  })

  test("ratchets as-any and as-never assertions as their own categories", () => {
    const result = runCheck(
      "const a = 1 as any\nconst b = 1 as never\nconst c = 1 as any as string\nvoid [a, b, c]\n",
      {
        baseline: [
          { category: "AS any", count: 1, file: "src/input.ts" },
          { category: "AS never", count: 1, file: "src/input.ts" },
          { category: "DOUBLE", count: 1, file: "src/input.ts" },
        ],
      },
    )

    expect(result.exitCode).toBe(0)
  })

  test("ratchet-only skips the any-to-concrete gate", () => {
    const result = runCheck(
      'const parsed = JSON.parse("{}") as { required: string }\nvoid parsed\n',
      {
        args: ["--check", "--ratchet-only"],
        baseline: [{ category: "FROM any", count: 1, file: "src/input.ts" }],
      },
    )

    expect(result.exitCode).toBe(0)
  })
})

describe("find-casts ratchet", () => {
  const doubleCast = "const value = 1 as unknown as string\nvoid value\n"

  test("passes when the counts match the baseline", () => {
    const result = runCheck(doubleCast, { baseline: entry(1) })

    expect(result.exitCode).toBe(0)
    expect(output(result.stdout)).toContain("match baseline.json")
  })

  test("fails when a file gains an assertion", () => {
    const result = runCheck(doubleCast, { baseline: [] })

    expect(result.exitCode).toBe(1)
    expect(output(result.stderr)).toContain("src/input.ts\tDOUBLE x1")
  })

  test("fails until the baseline is lowered after an improvement", () => {
    const result = runCheck(doubleCast, { baseline: entry(2) })

    expect(result.exitCode).toBe(1)
    expect(output(result.stderr)).toContain("lower the ratchet")
  })

  test("treats a file with no baseline entry as zero", () => {
    const result = runCheck(doubleCast, { baseline: [] })

    expect(result.exitCode).toBe(1)
  })

  test("update refuses to raise a count", () => {
    const result = runCheck(doubleCast, {
      args: ["--update"],
      baseline: [],
    })

    expect(result.exitCode).toBe(1)
    expect(output(result.stderr)).toContain("only goes down")
  })

  test("update lowers a count", () => {
    const result = runCheck(doubleCast, {
      args: ["--update"],
      baseline: entry(3),
    })

    expect(result.exitCode).toBe(0)
  })

  test("update allows a count to move between files", () => {
    const result = runCheck(doubleCast, {
      args: ["--update"],
      baseline: [{ category: "DOUBLE", count: 1, file: "src/old-name.ts" }],
    })

    expect(result.exitCode).toBe(0)
  })

  test("update refuses a missing baseline; init seeds it", () => {
    const refused = runCheck(doubleCast, { args: ["--update"] })
    expect(refused.exitCode).toBe(2) // no --baseline at all

    const missing = runCheck(doubleCast, {
      args: ["--update", "--baseline", "nope.json"],
    })
    expect(missing.exitCode).toBe(2)
    expect(output(missing.stderr)).toContain("--init")

    const seeded = runCheck(doubleCast, {
      args: ["--init", "--baseline", "nope.json"],
    })
    expect(seeded.exitCode).toBe(0)
  })

  test("check fails when the baseline file is missing", () => {
    const result = runCheck(doubleCast, {
      args: ["--check", "--baseline", "nope.json"],
    })

    expect(result.exitCode).toBe(2)
  })

  test("a --baseline flag with no value is an error, not a disabled gate", () => {
    const result = runCheck(doubleCast, { args: ["--check", "--baseline"] })

    expect(result.exitCode).toBe(2)
  })

  test("counts parenthesised and non-top laundering casts as double casts", () => {
    const result = runCheck(
      "const a = (1 as unknown) as string\nconst b = {} as {} as string\nconst c = {} as object as string\nvoid [a, b, c]\n",
      { baseline: [{ category: "DOUBLE", count: 3, file: "src/input.ts" }] },
    )

    expect(result.exitCode).toBe(0)
  })

  test("counts any nested in a target type as as-any", () => {
    const result = runCheck("const a = {} as Record<string, any>\nvoid a\n", {
      baseline: [{ category: "AS any", count: 1, file: "src/input.ts" }],
    })

    expect(result.exitCode).toBe(0)
  })

  test("update and init write the live counts", () => {
    runCheck(doubleCast, { args: ["--update"], baseline: entry(3) })
    expect(writtenBaseline()).toEqual(entry(1))

    runCheck(doubleCast, { args: ["--init", "--baseline", "baseline.json"] })
    expect(writtenBaseline()).toEqual(entry(1))
  })

  test("update refuses a scope that would drop baseline entries", () => {
    const result = runCheck(doubleCast, {
      args: ["--update", "/nomatch/"],
      baseline: entry(1),
    })

    expect(result.exitCode).toBe(2)
    expect(output(result.stderr)).toContain("outside the scope")
    expect(writtenBaseline()).toEqual(entry(1))
  })

  test("a double cast is one row, not two, whatever the source type", () => {
    const result = runCheck(
      [
        "declare const anything: any",
        "declare const nothing: unknown",
        "type U = unknown",
        "const a = anything as any as string",
        "const b = nothing as unknown as string",
        "const c = nothing as Function as string",
        "const d = (nothing as unknown)! as string",
        "const e = <string>(<unknown>nothing)",
        "const f = nothing as U as string",
        "const g = nothing as (unknown) as string",
        "const h = nothing as unknown | string as string",
        "void [a, b, c, d, e, f, g, h]",
        "",
      ].join("\n"),
      { baseline: [{ category: "DOUBLE", count: 8, file: "src/input.ts" }] },
    )

    expect(output(result.stderr)).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test("any inside a target is counted even under another cast", () => {
    const result = runCheck(
      "declare const u: unknown\nconst a = u as Record<string, any> as { x: number }\nvoid a\n",
      { baseline: [{ category: "AS any", count: 1, file: "src/input.ts" }] },
    )

    expect(output(result.stderr)).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test.each([
    ["a zero count", [{ category: "DOUBLE", count: 0, file: "src/input.ts" }]],
    ["an unknown category", [{ category: "OTHER", count: 1, file: "x.ts" }]],
    [
      "a duplicate entry",
      [
        { category: "DOUBLE", count: 1, file: "src/input.ts" },
        { category: "DOUBLE", count: 1, file: "src/input.ts" },
      ],
    ],
  ])("rejects a baseline with %s", (_label, baseline) => {
    const result = runCheck(doubleCast, { baseline })

    expect(result.exitCode).toBe(2)
    expect(output(result.stderr)).toContain("invalid baseline")
  })

  test("rejects a baseline that is not JSON", () => {
    const result = runCheck(doubleCast, { baselineText: "nope" })

    expect(result.exitCode).toBe(2)
    expect(output(result.stderr)).toContain("not valid JSON")
  })

  describe("global fetch stubs in tests", () => {
    const stub = "const f = (() => {}) as unknown as typeof fetch\nvoid f\n"
    const objectStub =
      "const g = globalThis as unknown as { fetch: typeof fetch }\nvoid g\n"
    const args = ["--check", "--ratchet-only", "/tests/"]

    test("are not counted under tests/", () => {
      for (const source of [stub, objectStub]) {
        const result = runCheck(source, {
          args,
          baseline: [],
          file: "tests/input.ts",
        })
        expect(output(result.stderr)).toBe("")
        expect(result.exitCode).toBe(0)
      }
    })

    test("are still counted outside tests/", () => {
      const result = runCheck(stub, { baseline: [] })

      expect(result.exitCode).toBe(1)
    })

    test("other casts in tests are still counted", () => {
      const result = runCheck(
        "const f = {} as unknown as { fetch: typeof fetch; secret: string }\nvoid f\n",
        { args, baseline: [], file: "tests/input.ts" },
      )

      expect(result.exitCode).toBe(1)
    })
  })
})

describe("find-casts type resolution", () => {
  test("counts any and never reached through a type alias", () => {
    const result = runCheck(
      [
        "type A = any",
        "type N = never",
        "const a = 1 as A",
        "const b = 1 as N",
        "const c = { a: 1 } as Record<string, A>",
        "void [a, b, c]",
        "",
      ].join("\n"),
      {
        baseline: [
          { category: "AS any", count: 2, file: "src/input.ts" },
          { category: "AS never", count: 1, file: "src/input.ts" },
        ],
      },
    )

    expect(output(result.stderr)).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test("does not count the any in a library type's default arguments", () => {
    const result = runCheck(
      "declare const u: unknown\nconst a = u as AsyncIterable<string>\nvoid a\n",
      {
        baseline: [
          { category: "from unknown", count: 1, file: "src/input.ts" },
        ],
      },
    )

    expect(output(result.stderr)).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test("counts Object and intersection intermediates as double casts", () => {
    const result = runCheck(
      [
        "declare const u: unknown",
        "const a = u as Object as string",
        "const b = u as unknown & {} as string",
        "void [a, b]",
        "",
      ].join("\n"),
      { baseline: [{ category: "DOUBLE", count: 2, file: "src/input.ts" }] },
    )

    expect(output(result.stderr)).toBe("")
    expect(result.exitCode).toBe(0)
  })

  test("does not treat a mapped type over a generic as an empty object", () => {
    const result = runCheck(
      [
        "function narrow<T>(value: T) {",
        "  const a = value as Partial<T> as { z: 1 }",
        "  const b = value as Readonly<T> as { z: 1 }",
        "  const c = value as { [P in keyof T]: T[P] } as { z: 1 }",
        "  return [a, b, c]",
        "}",
        "void narrow",
        "",
      ].join("\n"),
      { baseline: [] },
    )

    expect(output(result.stderr)).not.toContain("DOUBLE")
  })
})
