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

  test("filters by a name glob", async () => {
    write("opus-a", "FROM gpt-test\n")
    write("opus-b", "FROM gpt-test\n")
    write("sonnet", "FROM gpt-test\n")

    const names = (await list("?name=opus-*")).files.map((f) => f.name)
    expect(names).toEqual(["opus-a", "opus-b"])
  })
})

describe("PUT /settings/api/modelfiles/:name", () => {
  test("creates a file that parses and returns its status", async () => {
    const response = await put("fresh", { text: "FROM gpt-test\n" })

    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      name: "fresh",
      state: "active",
      disabled: false,
    })
    expect(fs.readFileSync(path.join(folder, "fresh.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
    expect(modelfiles().has("fresh")).toBe(true)
  })

  test("refuses text that doesn't parse, naming the line, and writes nothing", async () => {
    write("keep", "FROM gpt-test\n")

    const response = await put("keep", { text: "FROM gpt-test\nBANANA x\n" })

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      error: {
        message:
          "BANANA isn't a Modelfile instruction (line 2). Nothing was written.",
        type: "invalid_request_error",
      },
    })
    expect(fs.readFileSync(path.join(folder, "keep.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
  })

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

  test("answers 404 for enabling a file that doesn't exist", async () => {
    const response = await put("nobody", { enabled: true })
    expect(response.status).toBe(404)
  })

  test("answers 400 for a name that can't be a Modelfile", async () => {
    const response = await put("-bad", { text: "FROM gpt-test\n" })
    expect(response.status).toBe(400)
  })

  test("never moves a file onto one already in the other folder", async () => {
    write("review", "FROM gpt-test\n")
    write("review", "FROM old\n", disabled)

    const response = await put("review", { enabled: false })

    expect(response.status).toBe(409)
    expect(fs.readFileSync(path.join(folder, "review.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
    expect(
      fs.readFileSync(path.join(disabled, "review.Modelfile"), "utf8"),
    ).toBe("FROM old\n")
  })

  test("refuses a name that differs from an existing file only in case, writing nothing", async () => {
    write("foo", "FROM gpt-test\n")

    const response = await put("Foo", { text: "FROM other\n" })

    expect(response.status).toBe(409)
    expect(
      ((await response.json()) as { error: { message: string } }).error.message,
    ).toContain('Use "foo"')
    expect(fs.readFileSync(path.join(folder, "foo.Modelfile"), "utf8")).toBe(
      "FROM gpt-test\n",
    )
  })

  test("refuses to enable a file when another differs from it only in case", async () => {
    write("Review", "FROM gpt-test\n")
    write("review", "FROM old\n", disabled)

    const response = await put("review", { enabled: true })

    expect(response.status).toBe(409)
    expect(fs.existsSync(path.join(disabled, "review.Modelfile"))).toBe(true)
  })

  test("answers 400 for a body with neither text nor enabled", async () => {
    const response = await put("x", {})
    expect(response.status).toBe(400)
  })
})

describe("modelfiles.changed", () => {
  test("is published when a PUT changes the folder", async () => {
    startModelfileEvents()
    const events: Array<ModelfilesListResponse> = []
    const stop = settingsEventBus.subscribe("modelfiles.changed", (event) =>
      events.push(event),
    )
    try {
      await put("fresh", { text: "FROM gpt-test\n" })
    } finally {
      stop()
    }
    expect(events.length).toBeGreaterThan(0)
    expect(events.at(-1)?.files.map((f) => f.name)).toEqual(["fresh"])
  })
})

describe("modelfiles.changed, only on change", () => {
  test("is published for a change inside models/disabled/", async () => {
    write("old", "FROM gpt-test\n", disabled)
    startModelfileEvents()
    const events: Array<ModelfilesListResponse> = []
    const stop = settingsEventBus.subscribe("modelfiles.changed", (event) =>
      events.push(event),
    )
    try {
      await put("old", { text: "FROM gpt-test\nPARAMETER temperature 0.5\n" })
    } finally {
      stop()
    }
    expect(events).toHaveLength(1)
    expect(events[0]?.files[0]?.text).toContain("temperature")
  })

  test("isn't published again when the catalog is replaced with no effect", async () => {
    startModelfileEvents()
    const events: Array<ModelfilesListResponse> = []
    const stop = settingsEventBus.subscribe("modelfiles.changed", (event) =>
      events.push(event),
    )
    try {
      await put("fresh", { text: "FROM gpt-test\n" })
      const before = events.length
      if (state.models) setModels(state.models)
      expect(events).toHaveLength(before)
    } finally {
      stop()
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
