import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test"
import consola from "consola"
import { Hono } from "hono"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import type { ModelfilesListResponse } from "~/lib/config/settings-types"

import { settingsEventBus } from "~/lib/config/settings-events"
import {
  __stopModelfileEventsForTests,
  moveWithoutReplacing,
  startModelfileEvents,
} from "~/lib/models/modelfile-api"
import { __resetModelfileStatusesForTests } from "~/lib/models/modelfile-status"
import {
  __setModelfileRegistryForTests,
  createModelfileRegistry,
  modelfiles,
} from "~/lib/models/modelfiles"
import { PATHS } from "~/lib/platform/paths"
import { setModels, state } from "~/lib/runtime-state/state"
import { modelfilesRoutes } from "~/routes/settings/modelfiles"

// The Settings API over the Modelfile folder. The folder is the sandbox's
// `<app dir>/models`; the registry reads it on every look so a test sees
// its own writes.

const folder = path.join(PATHS.APP_DIR, "models")
const disabled = path.join(folder, "disabled")
const originalModels = state.models

function app(): Hono {
  return new Hono().route("/modelfiles", modelfilesRoutes)
}

function write(name: string, text: string, dir = folder): void {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${name}.Modelfile`), text)
}

async function list(query = ""): Promise<ModelfilesListResponse> {
  const response = await app().request(`/modelfiles${query}`)
  expect(response.status).toBe(200)
  return (await response.json()) as ModelfilesListResponse
}

async function put(name: string, body: unknown): Promise<Response> {
  return await app().request(`/modelfiles/${name}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  const silent = Object.assign(() => {}, { raw: () => {} })
  for (const level of ["warn", "info"] as const) {
    spyOn(consola, level).mockImplementation(silent)
  }
  fs.rmSync(folder, { recursive: true, force: true })
  __resetModelfileStatusesForTests()
  __setModelfileRegistryForTests(
    createModelfileRegistry({ dir: folder, minRescanMs: 0 }),
  )
  setModels({
    object: "list",
    data: [
      {
        capabilities: {
          family: "gpt-test",
          limits: { max_prompt_tokens: 100_000 },
          object: "model_capabilities",
          supports: {},
          tokenizer: "o200k_base",
          type: "chat",
        },
        id: "gpt-test",
        model_picker_enabled: true,
        name: "gpt-test",
        object: "model",
        preview: false,
        supported_endpoints: ["/chat/completions"],
        vendor: "test",
        version: "1",
      },
    ],
  })
})

afterEach(() => {
  __stopModelfileEventsForTests()
  __resetModelfileStatusesForTests()
  __setModelfileRegistryForTests(undefined)
  fs.rmSync(folder, { recursive: true, force: true })
  state.models = originalModels
})

describe("GET /settings/api/modelfiles", () => {
  test("lists each file with its text and status, disabled ones marked", async () => {
    write("good", "FROM gpt-test\n")
    write("ghost", "FROM no-such\n")
    write("old", "FROM gpt-test\n", disabled)

    const body = await list()

    expect(body.folder).toBe(folder)
    expect(
      body.files.map(({ name, state, disabled: off }) => ({
        name,
        state,
        off,
      })),
    ).toEqual([
      { name: "ghost", state: "unavailable", off: false },
      { name: "good", state: "active", off: false },
      { name: "old", state: "disabled", off: true },
    ])
    expect(body.files[1]).toMatchObject({
      text: "FROM gpt-test\n",
      from: "gpt-test",
      policy: "warn",
    })
    expect(body.files[0]?.reason).toBe(
      `FROM "no-such" isn't in the model catalog`,
    )
  })

  test("lists each file's ALIAS names, even when it doesn't parse or is disabled", async () => {
    write("named", "FROM gpt-test\nALIAS quick\nALIAS gpt-test-quick\n")
    write("broken", "FROM gpt-test\nALIAS fix-me\nBANANA x\n")
    write("off", "FROM gpt-test\nALIAS later\n", disabled)
    write("plain", "FROM gpt-test\n")

    const aliases = Object.fromEntries(
      (await list()).files.map((file) => [file.name, file.aliases]),
    )

    expect(aliases).toEqual({
      named: ["quick", "gpt-test-quick"],
      broken: ["fix-me"],
      off: ["later"],
      plain: [],
    })
  })

  test("reads the folder first, so a file moved by hand is listed once", async () => {
    // A registry that rereads only when asked, as a watched one between
    // events.
    __setModelfileRegistryForTests(
      createModelfileRegistry({ dir: folder, minRescanMs: Infinity }),
    )
    write("moved", "FROM gpt-test\n")
    expect((await list()).files.map((entry) => entry.name)).toEqual(["moved"])

    fs.mkdirSync(disabled, { recursive: true })
    fs.renameSync(
      path.join(folder, "moved.Modelfile"),
      path.join(disabled, "moved.Modelfile"),
    )

    expect((await list()).files).toMatchObject([
      { name: "moved", disabled: true },
    ])
  })

  test("a pathological glob answers at once", async () => {
    write("a".repeat(80), "FROM gpt-test\n")
    const glob = `${"*a".repeat(30)}*b`
    const started = performance.now()

    expect((await list(`?name=${glob}`)).files).toEqual([])
    expect(performance.now() - started).toBeLessThan(500)
  })

  test("filters by a name glob", async () => {
    write("opus-a", "FROM gpt-test\n")
    write("opus-b", "FROM gpt-test\n")
    write("sonnet", "FROM gpt-test\n")

    const names = (await list("?name=opus-*")).files.map((f) => f.name)
    expect(names).toEqual(["opus-a", "opus-b"])
  })
})

describe("PUT /settings/api/modelfiles/:name", () => {
  test("disables a file by moving it, and enables it again", async () => {
    write("toggle", "FROM gpt-test\n")

    const off = await put("toggle", { enabled: false })
    expect(off.status).toBe(200)
    expect(await off.json()).toMatchObject({
      disabled: true,
      state: "disabled",
    })
    expect(fs.existsSync(path.join(disabled, "toggle.Modelfile"))).toBe(true)
    expect(modelfiles().has("toggle")).toBe(false)

    const on = await put("toggle", { enabled: true })
    expect(await on.json()).toMatchObject({ disabled: false, state: "active" })
    expect(modelfiles().has("toggle")).toBe(true)
  })

  test("answers 404 for a file that doesn't exist, or whose name differs only in case", async () => {
    write("foo", "FROM gpt-test\n")

    expect((await put("nobody", { enabled: true })).status).toBe(404)
    expect((await put("Foo", { enabled: false })).status).toBe(404)
    expect(fs.existsSync(path.join(folder, "foo.Modelfile"))).toBe(true)
  })

  test("never moves a file onto one of the same name, ignoring case, in the other folder", async () => {
    write("review", "FROM gpt-test\n")
    write("Review", "FROM old\n", disabled)

    const response = await put("review", { enabled: false })

    expect(response.status).toBe(409)
    expect(fs.readFileSync(path.join(folder, "review.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
    expect(
      fs.readFileSync(path.join(disabled, "Review.Modelfile"), "utf8"),
    ).toBe("FROM old\n")
  })

  test("refuses, keeping both files, when the destination appears during the move", () => {
    write("late", "FROM gpt-test\n")
    write("late", "FROM someone-else\n", disabled)
    // As if the destination were written after any check for it.
    // The preload restores the spy.
    spyOn(fs, "existsSync").mockReturnValue(false)

    expect(
      moveWithoutReplacing(
        path.join(folder, "late.Modelfile"),
        path.join(disabled, "late.Modelfile"),
      ),
    ).toBe("exists")
    expect(fs.readFileSync(path.join(folder, "late.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
    expect(fs.readFileSync(path.join(disabled, "late.Modelfile"), "utf8")).toBe(
      "FROM someone-else\n",
    )
  })

  test("moves a symbolic link as a link", () => {
    write("target", "FROM gpt-test\n", path.join(folder, "elsewhere"))
    fs.symlinkSync(
      path.join(folder, "elsewhere", "target.Modelfile"),
      path.join(folder, "linked.Modelfile"),
    )
    fs.mkdirSync(disabled, { recursive: true })

    expect(
      moveWithoutReplacing(
        path.join(folder, "linked.Modelfile"),
        path.join(disabled, "linked.Modelfile"),
      ),
    ).toBe("moved")
    expect(
      fs.lstatSync(path.join(disabled, "linked.Modelfile")).isSymbolicLink(),
    ).toBe(true)
  })

  test("answers 409 and moves nothing when models/disabled is a file", async () => {
    write("keep", "FROM gpt-test\n")
    fs.writeFileSync(disabled, "not a folder")

    const response = await put("keep", { enabled: false })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      error: {
        message: `"keep" can't be disabled: ${disabled} exists and isn't a folder.`,
      },
    })
    expect(fs.existsSync(path.join(folder, "keep.Modelfile"))).toBe(true)
    expect(fs.readFileSync(disabled, "utf8")).toBe("not a folder")
  })

  test("answers 400 for an encoded path in the name, leaving files outside alone", async () => {
    const outside = path.join(PATHS.APP_DIR, "x.Modelfile")
    fs.writeFileSync(outside, "FROM gpt-test\n")
    try {
      expect((await put("a%2F..%2Fx", { enabled: false })).status).toBe(400)
      expect((await put("..%2Fx", { enabled: false })).status).toBe(400)
      expect(fs.readFileSync(outside, "utf8")).toBe("FROM gpt-test\n")
    } finally {
      fs.rmSync(outside, { force: true })
    }
  })

  test("enabling a file that is already enabled leaves it in place", async () => {
    write("here", "FROM gpt-test\n")

    const response = await put("here", { enabled: true })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      name: "here",
      disabled: false,
    })
    expect(fs.existsSync(path.join(folder, "here.Modelfile"))).toBe(true)
    expect(fs.existsSync(path.join(disabled, "here.Modelfile"))).toBe(false)
  })

  test("answers 400 for a name that can't be a Modelfile", async () => {
    expect((await put("-bad", { enabled: false })).status).toBe(400)
  })

  test("answers 400 for a body without enabled, or with anything else", async () => {
    write("x", "FROM gpt-test\n")
    expect((await put("x", {})).status).toBe(400)
    expect((await put("x", { text: "FROM other\n" })).status).toBe(400)
    expect(fs.readFileSync(path.join(folder, "x.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
  })
})

describe("modelfiles.changed", () => {
  test("is published once when a PUT moves a file, and not for a catalog that changes nothing", async () => {
    write("fresh", "FROM gpt-test\n")
    startModelfileEvents()
    const events: Array<ModelfilesListResponse> = []
    const stop = settingsEventBus.subscribe("modelfiles.changed", (event) =>
      events.push(event),
    )
    try {
      await put("fresh", { enabled: false })
      expect(events).toHaveLength(1)
      expect(events[0]?.files).toMatchObject([
        { name: "fresh", disabled: true },
      ])

      if (state.models) setModels(state.models)
      expect(events).toHaveLength(1)
    } finally {
      stop()
    }
  })
})

describe("modelfiles.changed with nobody listening", () => {
  test("isn't published", async () => {
    write("quiet", "FROM gpt-test\n")
    startModelfileEvents()
    // The preload restores the spy.
    const publish = spyOn(settingsEventBus, "publish")

    await put("quiet", { enabled: false })

    expect(
      publish.mock.calls.filter(([name]) => name === "modelfiles.changed"),
    ).toEqual([])
  })
})

describe("modelfiles.changed after a gap with no listener", () => {
  test("is published even when it matches the last event sent", async () => {
    write("flip", "FROM gpt-test\n")
    startModelfileEvents()
    const first: Array<ModelfilesListResponse> = []
    const stopFirst = settingsEventBus.subscribe(
      "modelfiles.changed",
      (event) => first.push(event),
    )
    await put("flip", { enabled: false })
    stopFirst()
    expect(first).toHaveLength(1)

    // Nobody listens while it changes back.
    await put("flip", { enabled: true })

    const second: Array<ModelfilesListResponse> = []
    const stopSecond = settingsEventBus.subscribe(
      "modelfiles.changed",
      (event) => second.push(event),
    )
    try {
      await put("flip", { enabled: false })
      expect(second).toHaveLength(1)
      expect(second[0]).toEqual(first[0])
    } finally {
      stopSecond()
    }
  })
})

describe("watching the folder", () => {
  test("a file written by hand is read without anyone asking", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "modelfiles-watch-"))
    try {
      const registry = createModelfileRegistry({ dir, watch: true })
      expect(registry.current().size).toBe(0)
      let changes = 0
      registry.subscribe?.(() => {
        changes += 1
      })

      // The watch starts asynchronously (FSEvents on macOS), so a write in
      // its first moments can come before it is listening. Write again until
      // it reports one; every write is a real hand edit it must pick up.
      const deadline = Date.now() + 5000
      for (let n = 0; changes === 0 && Date.now() < deadline; n += 1) {
        fs.writeFileSync(
          path.join(dir, "fresh.Modelfile"),
          `FROM gpt-test\nPARAMETER seed ${n}\n`,
        )
        await Bun.sleep(400)
      }

      expect(changes).toBeGreaterThan(0)
      expect(registry.current().has("fresh")).toBe(true)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
