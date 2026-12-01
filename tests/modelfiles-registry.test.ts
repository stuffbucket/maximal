import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { createModelfileRegistry } from "~/lib/models/modelfiles"

let dir: string
let tick: number

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "modelfiles-"))
  tick = 1_000_000
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

/** Writes `text` and gives the file a fresh mtime, so edits are always seen. */
function write(file: string, text: string): string {
  const target = path.join(dir, file)
  fs.writeFileSync(target, text)
  tick += 10_000
  fs.utimesSync(target, tick / 1000, tick / 1000)
  return target
}

function silentWarn() {
  const silent = Object.assign(() => {}, { raw: () => {} })
  return spyOn(consola, "warn").mockImplementation(silent)
}

describe("createModelfileRegistry", () => {
  test("a missing directory is an empty registry without warnings", () => {
    const warn = silentWarn()
    const registry = createModelfileRegistry({
      dir: path.join(dir, "nope"),
      minRescanMs: 0,
    })
    expect(registry.current().size).toBe(0)
    expect(warn).not.toHaveBeenCalled()
  })

  test("loads every valid file", () => {
    write("a.Modelfile", "FROM claude-opus-5.5\n")
    write("b.Modelfile", "FROM gpt-5.5\nPARAMETER reasoning_effort low\n")
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect([...registry.current().keys()].sort()).toEqual(["a", "b"])
    expect(registry.current().get("b")?.reasoningEffort).toBe("low")
  })

  test("sees files added, edited and deleted on the next read", () => {
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect(registry.current().size).toBe(0)

    const file = write("a.Modelfile", "FROM claude-opus-5.5\n")
    expect(registry.current().get("a")?.from).toBe("claude-opus-5.5")

    write("a.Modelfile", "FROM gpt-5.5\n")
    expect(registry.current().get("a")?.from).toBe("gpt-5.5")

    fs.rmSync(file)
    expect(registry.current().has("a")).toBe(false)
  })

  test("rescans at most once per minRescanMs", () => {
    let now = 5000
    const registry = createModelfileRegistry({
      dir,
      minRescanMs: 1000,
      now: () => now,
    })
    write("a.Modelfile", "FROM claude-opus-5.5\n")
    expect(registry.current().get("a")?.from).toBe("claude-opus-5.5")

    write("a.Modelfile", "FROM gpt-5.5\n")
    now += 500
    expect(registry.current().get("a")?.from).toBe("claude-opus-5.5")
    now += 500
    expect(registry.current().get("a")?.from).toBe("gpt-5.5")
  })

  test("skips a broken file and warns once per version", () => {
    const warn = silentWarn()
    write("good.Modelfile", "FROM claude-opus-5.5\n")
    const bad = write(
      "bad.Modelfile",
      "FROM claude-opus-5.5\nSYSTEM be terse\n",
    )
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })

    expect([...registry.current().keys()]).toEqual(["good"])
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      `Modelfile ${bad} line 2: SYSTEM isn't supported yet`,
    )

    registry.current()
    expect(warn).toHaveBeenCalledTimes(1)

    write("bad.Modelfile", "FROM claude-opus-5.5\nTEMPLATE x\n")
    registry.current()
    expect(warn).toHaveBeenCalledTimes(2)
  })

  test("an empty file is absent until it is rewritten valid", () => {
    const warn = silentWarn()
    write("a.Modelfile", "")
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect(registry.current().has("a")).toBe(false)

    write("a.Modelfile", "FROM claude-opus-5.5\n")
    expect(registry.current().get("a")?.from).toBe("claude-opus-5.5")
    expect(warn).toHaveBeenCalledTimes(1)
  })

  test("ignores files whose names aren't valid Modelfile names", () => {
    const warn = silentWarn()
    write("notes.txt", "FROM claude-opus-5.5\n")
    write("bad name.Modelfile", "FROM claude-opus-5.5\n")
    write(".Modelfile", "FROM claude-opus-5.5\n")
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect(registry.current().size).toBe(0)
    expect(warn).not.toHaveBeenCalled()
  })
})
