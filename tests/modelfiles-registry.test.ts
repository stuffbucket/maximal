import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import {
  __setModelfileRegistryForTests,
  createModelfileRegistry,
  type ModelfileFile,
  modelfiles,
  modelfileSet,
  noteClientSession,
} from "~/lib/models/modelfiles"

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

  test("keeps a broken file out of use but in the set, blocking its name", () => {
    const warn = silentWarn()
    write("good.Modelfile", "FROM claude-opus-5.5\n")
    const bad = write(
      "bad.Modelfile",
      "FROM claude-opus-5.5\nBANANA be terse\n",
    )
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    const set = registry.current()

    expect([...set.keys()]).toEqual(["good"])
    expect(set.files.map((entry) => entry.name)).toEqual(["bad", "good"])
    expect(set.blocked.get("bad")).toEqual({
      reason: "invalid",
      file: bad,
      failure: {
        ok: false,
        line: 2,
        message: "BANANA isn't a Modelfile instruction",
      },
      byAlias: false,
    })
    // The registry doesn't log; statuses do.
    expect(warn).not.toHaveBeenCalled()
  })

  test("an empty file is blocked until it is rewritten valid", () => {
    write("a.Modelfile", "")
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect(registry.current().has("a")).toBe(false)
    expect(registry.current().blocked.get("a")?.reason).toBe("invalid")

    write("a.Modelfile", "FROM claude-opus-5.5\n")
    expect(registry.current().get("a")?.from).toBe("claude-opus-5.5")
    expect(registry.current().blocked.has("a")).toBe(false)
  })

  test("returns the same set until the folder changes", () => {
    write("a.Modelfile", "FROM claude-opus-5.5\n")
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    const first = registry.current()
    expect(registry.current()).toBe(first)

    write("b.Modelfile", "FROM gpt-6-sol\n")
    const second = registry.current()
    expect(second).not.toBe(first)
    expect(registry.current()).toBe(second)
  })

  test("loads a valid file and silently skips a folder named x.Modelfile", () => {
    const warn = silentWarn()
    write("good.Modelfile", "FROM smoke-base\n")
    fs.mkdirSync(path.join(dir, "x.Modelfile"))
    const set = createModelfileRegistry({ dir, minRescanMs: 0 }).current()
    expect(set.get("good")?.from).toBe("smoke-base")
    expect(warn).not.toHaveBeenCalled()
    expect(set.files.map((entry) => entry.name)).toEqual(["good"])
  })

  test.skipIf(process.platform === "win32")(
    "skips a FIFO named *.Modelfile without waiting on it",
    () => {
      const warn = silentWarn()
      expect(
        Bun.spawnSync(["mkfifo", path.join(dir, "pipe.Modelfile")]).exitCode,
      ).toBe(0)
      const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
      const set = registry.current()
      expect(set.size).toBe(0)
      expect(set.files).toEqual([])
      expect(warn).not.toHaveBeenCalled()
    },
    2000,
  )

  test("rereads a file rewritten with the same mtime but a new size", () => {
    const file = write("a.Modelfile", "FROM claude-opus-5.5\n")
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect(registry.current().get("a")?.from).toBe("claude-opus-5.5")

    const { mtime } = fs.statSync(file)
    fs.writeFileSync(file, "FROM gpt-5.5-longer\n")
    fs.utimesSync(file, mtime, mtime)
    expect(registry.current().get("a")?.from).toBe("gpt-5.5-longer")
  })

  test("keeps rescanning when the wall clock is set back", () => {
    let wallClock = Date.now()
    // The preload restores the spy.
    spyOn(Date, "now").mockImplementation(() => wallClock)
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    expect(registry.current().size).toBe(0)
    write("a.Modelfile", "FROM claude-opus-5.5\n")
    wallClock -= 3_600_000
    expect(registry.current().has("a")).toBe(true)
  })

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "lists a file it can't read as invalid, and logs it once, until it can",
    () => {
      const warn = silentWarn()
      const file = write("locked.Modelfile", "FROM claude-opus-5.5\n")
      fs.chmodSync(file, 0o000)
      const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
      const locked = registry.current()
      expect(locked.size).toBe(0)
      expect(locked.files).toEqual([
        {
          file,
          name: "locked",
          result: {
            ok: false,
            line: null,
            message: "the file can't be read (EACCES)",
          },
        },
      ])
      // Still unreadable: the same set, so nothing downstream reworks it.
      expect(registry.refresh?.()).toBe(locked)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]?.[0])).toContain(file)

      fs.chmodSync(file, 0o600)
      expect(registry.current().has("locked")).toBe(true)
      fs.chmodSync(file, 0o000)
      write("other.Modelfile", "FROM gpt-5.5\n")
      registry.refresh?.()
      expect(warn).toHaveBeenCalledTimes(2)
    },
  )

  test("a listener that throws is logged, and the others still hear", () => {
    const warn = silentWarn()
    const registry = createModelfileRegistry({ dir, minRescanMs: 0 })
    registry.current()
    let heard = 0
    registry.subscribe?.(() => {
      throw new Error("listener broke")
    })
    registry.subscribe?.(() => {
      heard += 1
    })
    write("a.Modelfile", "FROM claude-opus-5.5\n")

    expect(registry.current().has("a")).toBe(true)
    expect(heard).toBe(1)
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

function ok(file: string, name: string, from: string): ModelfileFile {
  return { file, name, result: { ok: true, modelfile: { name, from, file } } }
}

// Two files can share a name only where the file system tells
// `opus.Modelfile` from `opus.modelfile` (not macOS by default), so the rule
// is pinned on the set itself.
describe("modelfileSet", () => {
  test("blocks a name two files claim, for both, whatever their order", () => {
    const a = ok("/m/opus.Modelfile", "opus", "claude-opus-5.5")
    const b = ok("/m/opus.modelfile", "opus", "gpt-6-sol")
    for (const files of [
      [a, b],
      [b, a],
    ]) {
      const set = modelfileSet(files)
      expect(set.has("opus")).toBe(false)
      expect(set.blocked.get("opus")).toEqual({
        reason: "clash",
        clash: { name: "opus", files: files.map((entry) => entry.file) },
        byAlias: false,
      })
    }
  })

  test("a file that doesn't parse still clashes with one that does", () => {
    const set = modelfileSet([
      ok("/m/opus.Modelfile", "opus", "claude-opus-5.5"),
      {
        file: "/m/opus.modelfile",
        name: "opus",
        result: {
          ok: false,
          line: 1,
          message: "NOT isn't a Modelfile instruction",
        },
      },
    ])
    expect(set.has("opus")).toBe(false)
    expect(set.blocked.get("opus")?.reason).toBe("clash")
  })

  test("keeps every other name usable", () => {
    const set = modelfileSet([
      ok("/m/a.Modelfile", "a", "claude-opus-5.5"),
      ok("/m/opus.Modelfile", "opus", "claude-opus-5.5"),
      ok("/m/opus.modelfile", "opus", "gpt-6-sol"),
    ])
    expect([...set.keys()]).toEqual(["a"])
  })
})

function withAliases(
  file: string,
  name: string,
  aliases: Array<string>,
): ModelfileFile {
  return {
    file,
    name,
    result: {
      ok: true,
      modelfile: { name, from: "claude-opus-5.5", file, aliases },
    },
  }
}

describe("modelfileSet with ALIAS", () => {
  test("answers to the file name and every alias", () => {
    const set = modelfileSet([
      withAliases("/m/opus.Modelfile", "opus", ["claude-opus-5.5", "big"]),
    ])
    expect([...set.keys()]).toEqual(["opus", "claude-opus-5.5", "big"])
    expect(set.get("big")?.name).toBe("opus")
  })

  test("two files with one alias are both switched off, every name", () => {
    const set = modelfileSet([
      withAliases("/m/a.Modelfile", "a", ["claude-opus-5.5", "only-a"]),
      withAliases("/m/b.Modelfile", "b", ["claude-opus-5.5"]),
    ])
    expect(set.size).toBe(0)
    const clash = {
      name: "claude-opus-5.5",
      files: ["/m/a.Modelfile", "/m/b.Modelfile"],
    }
    expect(set.blocked.get("claude-opus-5.5")).toEqual({
      reason: "clash",
      clash,
      byAlias: true,
    })
    expect(set.blocked.get("only-a")).toEqual({
      reason: "clash",
      clash,
      byAlias: true,
    })
    expect(set.blocked.get("a")).toEqual({
      reason: "clash",
      clash,
      byAlias: false,
    })
    expect(set.clashes.get("/m/b.Modelfile")).toEqual([clash])
  })

  test("an alias that is another file's name clashes with it", () => {
    const set = modelfileSet([
      withAliases("/m/a.Modelfile", "a", ["b"]),
      withAliases("/m/b.Modelfile", "b", []),
    ])
    expect(set.size).toBe(0)
    expect(set.blocked.get("b")).toMatchObject({
      reason: "clash",
      clash: { name: "b", files: ["/m/a.Modelfile", "/m/b.Modelfile"] },
    })
  })
})

describe("noteClientSession", () => {
  afterEach(() => {
    __setModelfileRegistryForTests(undefined)
  })

  test("a new client session rereads the folder; a known one doesn't", () => {
    let now = 0
    __setModelfileRegistryForTests(
      createModelfileRegistry({ dir, minRescanMs: 60_000, now: () => now }),
    )
    expect(modelfiles().size).toBe(0)

    write("first.Modelfile", "FROM gpt-test\n")
    now += 1
    expect(modelfiles().has("first")).toBe(false)
    noteClientSession(`a-${dir}`)
    expect(modelfiles().has("first")).toBe(true)

    write("second.Modelfile", "FROM gpt-test\n")
    noteClientSession(`a-${dir}`)
    expect(modelfiles().has("second")).toBe(false)
    noteClientSession(undefined)
    expect(modelfiles().has("second")).toBe(false)
    noteClientSession(`b-${dir}`)
    expect(modelfiles().has("second")).toBe(true)
  })
})
