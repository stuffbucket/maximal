import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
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
  options: { args?: Array<string>; baseline?: unknown } = {},
): ReturnType<typeof Bun.spawnSync> {
  const directory = mkdtempSync(join(tmpdir(), "maximal-find-casts-"))
  directories.push(directory)
  mkdirSync(join(directory, "src"))
  writeFileSync(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "ESNext",
        noEmit: true,
        strict: true,
        target: "ESNext",
      },
      include: ["src/**/*"],
    }),
  )
  writeFileSync(join(directory, "src/input.ts"), source)
  if (options.baseline !== undefined) {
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
      ...(options.baseline === undefined ?
        []
      : ["--baseline", "baseline.json"]),
    ],
    cwd: directory,
    stderr: "pipe",
    stdout: "pipe",
  })
}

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

  describe("ratchet", () => {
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
      expect(refused.exitCode).toBe(2)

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
  })
})
