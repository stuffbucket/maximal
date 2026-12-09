import { afterEach, describe, expect, test } from "bun:test"

import { createMockBackend } from "../scripts/ui-harness-api"
import {
  SCENARIOS,
  type ScenarioId,
  resolveScenario,
} from "../scripts/ui-harness-fixtures"
import {
  createModelfilesMock,
  modelfilesMixedSeed,
  modelfilesTwinsSeed,
} from "../scripts/ui-harness-modelfiles"
import {
  type ModelfilesCallFailure,
  type ModelfilesCallResult,
  type ModelfilesState,
  createListOrder,
  loadModelfiles,
  modelfileTone,
  selectedModelfile,
  toggleModelfile,
  toggleRefusal,
  toggleSettled,
  toggleStarted,
  withEntry,
} from "../shell/src/ui/features/models/modelfiles-state"
import {
  modelsShown,
  setModelsShown,
  subscribeModelsShown,
} from "../shell/src/ui/features/models/models-shown"
import {
  ModelfileEntry,
  ModelfilesListResponse,
} from "../src/lib/config/settings-types"

/**
 * Settings → Models → Modelfiles: the harness's mock of the folder (which
 * Storybook and the UI harness render), the hook's pure steps, and the live
 * `modelfiles.changed` stream the section follows.
 */

const BASE = "http://maximal.test/settings/api/modelfiles"

const put = (name: string, body: unknown): Request =>
  new Request(`${BASE}/${encodeURIComponent(name)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

async function listOf(
  backend: ReturnType<typeof createMockBackend>,
  query = "",
): Promise<ModelfilesListResponse> {
  const response = await backend.handle(new Request(`${BASE}${query}`))
  expect(response?.status).toBe(200)
  return ModelfilesListResponse.parse(await response?.json())
}

describe("the list", () => {
  test("every scenario's folder answers with the wire contract", () => {
    for (const id of Object.keys(SCENARIOS) as Array<ScenarioId>) {
      const list = createModelfilesMock(resolveScenario(id).modelfiles).list()
      expect(ModelfilesListResponse.safeParse(list).success).toBe(true)
    }
    expect(
      createModelfilesMock(
        resolveScenario("modelfiles-empty").modelfiles,
      ).list().files,
    ).toEqual([])
  })

  test("the mixed folder shows every status and policy, disabled files last", async () => {
    const { folder, files } = await listOf(createMockBackend("signed-in"))
    expect(folder).toBe(modelfilesMixedSeed.folder)
    expect(new Set(files.map((file) => file.state))).toEqual(
      new Set(["active", "invalid", "conflict", "unavailable", "disabled"]),
    )
    expect(new Set(files.map((file) => file.policy))).toEqual(
      new Set(["drop", "warn", "error", undefined]),
    )
    for (const file of files.filter((entry) => entry.state !== "active")) {
      if (file.state !== "disabled") expect(file.reason).toBeTruthy()
    }
    const withWarnings = files.filter((file) => file.warnings?.length)
    expect(withWarnings.map((file) => file.state)).toEqual(["active"])
    const firstDisabled = files.findIndex((file) => file.disabled)
    expect(firstDisabled).toBeGreaterThan(0)
    expect(files.slice(firstDisabled).every((file) => file.disabled)).toBe(true)
    expect(files[firstDisabled].file).toBe(
      `${folder}/disabled/${files[firstDisabled].name}.Modelfile`,
    )
  })

  test("a disabled twin opens its own file", () => {
    const { folder, files } = createModelfilesMock(modelfilesTwinsSeed).list()
    const [enabled, disabled] = files
    expect(enabled.name).toBe(disabled.name)
    expect(enabled.file).toBe(`${folder}/quick-chat.Modelfile`)
    expect(disabled.file).toBe(`${folder}/disabled/quick-chat.Modelfile`)

    for (const entry of files) {
      expect(
        selectedModelfile(files, { name: entry.name, file: entry.file }),
      ).toBe(entry)
    }
    // A file that moved before its new path was known is found by name.
    expect(
      selectedModelfile([disabled], { name: "quick-chat", file: enabled.file }),
    ).toBe(disabled)
    expect(
      selectedModelfile(files, {
        name: "gone",
        file: `${folder}/gone.Modelfile`,
      }),
    ).toBeNull()
    expect(selectedModelfile(files, null)).toBeNull()
  })

  test("a name glob narrows the list, as the real route's does", async () => {
    const backend = createMockBackend("signed-in")
    const { files } = await listOf(backend, "?name=*-review")
    expect(files.map((file) => file.name)).toEqual(["fast-review"])
    expect((await listOf(backend, "?name=quic?")).files).toHaveLength(1)
  })
})

describe("the toggle", () => {
  test("Disable moves a file into disabled/ and reports the new folder once", async () => {
    const backend = createMockBackend("signed-in")
    const frames: Array<ModelfilesListResponse> = []
    backend.onModelfilesChange((list) => frames.push(list))

    const response = await backend.handle(
      put("fast-review", { enabled: false }),
    )
    expect(response?.status).toBe(200)
    const entry = ModelfileEntry.parse(await response?.json())
    expect(entry).toMatchObject({
      name: "fast-review",
      disabled: true,
      state: "disabled",
    })
    expect(entry.file).toContain("/disabled/fast-review.Modelfile")

    expect(frames).toHaveLength(1)
    expect(frames[0]).toEqual(await listOf(backend))
    expect(
      frames[0].files.filter((file) => file.disabled).map((file) => file.name),
    ).toEqual(["fast-review", "old-experiment"])

    // Nothing changed: no frame.
    await backend.handle(put("fast-review", { enabled: false }))
    expect(frames).toHaveLength(1)
  })

  test("Enable brings a file back with the status it has when enabled", async () => {
    const backend = createMockBackend("signed-in")
    const response = await backend.handle(
      put("old-experiment", { enabled: true }),
    )
    expect(ModelfileEntry.parse(await response?.json())).toMatchObject({
      disabled: false,
      state: "active",
      file: `${modelfilesMixedSeed.folder}/old-experiment.Modelfile`,
    })
  })

  test("a move onto a twin in the other folder is refused, as the real route refuses it", async () => {
    const mock = createModelfilesMock(modelfilesTwinsSeed)
    const before = mock.list()
    const frames: Array<unknown> = []
    mock.onChange((list) => frames.push(list))
    for (const enabled of [true, false]) {
      const response = await mock.handle(put("quick-chat", { enabled }))
      expect(response?.status).toBe(409)
      expect(await response?.json()).toMatchObject({
        error: {
          message: `"quick-chat" can't be ${enabled ? "enabled" : "disabled"}: ${before.files[enabled ? 0 : 1].file} is already there. Rename or remove one of them.`,
        },
      })
    }
    expect(mock.list()).toEqual(before)
    expect(frames).toHaveLength(0)
  })

  test("refusals name the problem and change nothing", async () => {
    const backend = createMockBackend("signed-in")
    const frames: Array<unknown> = []
    backend.onModelfilesChange((list) => frames.push(list))
    const missing = await backend.handle(put("nope", { enabled: true }))
    expect(missing?.status).toBe(404)
    expect(await missing?.json()).toMatchObject({
      error: { message: 'No Modelfile named "nope".' },
    })
    expect((await backend.handle(put("fast-review", {})))?.status).toBe(400)
    expect(frames).toHaveLength(0)
  })

  test("a reply replaces the file at its old path, or where a frame already put it", async () => {
    const before = createModelfilesMock(modelfilesMixedSeed).list()
    const mock = createModelfilesMock(modelfilesMixedSeed)
    const old = before.files.find((file) => file.name === "fast-review")
    if (!old) throw new Error("fixture lost fast-review")
    await mock.handle(put("fast-review", { enabled: false }))
    const after = mock.list()
    const moved = after.files.find((file) => file.name === "fast-review")
    if (!moved) throw new Error("fast-review vanished")

    const replyFirst = withEntry(before, old.file, moved)
    expect(
      replyFirst.files.find((file) => file.name === "fast-review"),
    ).toEqual(moved)
    expect(replyFirst.files).toHaveLength(before.files.length)

    const frameFirst = withEntry(after, old.file, moved)
    expect(frameFirst.files).toEqual(after.files)

    const gone = {
      ...before,
      files: before.files.filter((file) => file !== old),
    }
    expect(withEntry(gone, old.file, moved)).toBe(gone)
  })

  test("any refusal shows Maximal's own message; no answer or no key does not", () => {
    const conflict = toggleRefusal(
      {
        status: 409,
        error: JSON.stringify({
          error: {
            message: "quick.Modelfile is already in disabled/.",
            type: "invalid_request_error",
          },
        }),
      },
      "quick",
      false,
    )
    expect(conflict).toEqual({
      title: "Couldn't disable quick",
      detail: "quick.Modelfile is already in disabled/.",
      technical: "HTTP 409: quick.Modelfile is already in disabled/.",
    })
    for (const status of [400, 404, 500]) {
      expect(
        toggleRefusal(
          { status, error: '{"error":{"message":"why"}}' },
          "x",
          true,
        )?.detail,
      ).toBe("why")
    }
    expect(toggleRefusal({ status: 404, error: "" }, "x", true)?.title).toBe(
      "Couldn't enable x",
    )
    for (const status of [0, 401, 403]) {
      expect(toggleRefusal({ status, error: "" }, "x", true)).toBeNull()
    }
  })

  test("each status reads in its own tone", () => {
    expect(modelfileTone("active")).toBe("ready")
    expect(modelfileTone("unavailable")).toBe("warning")
    expect(modelfileTone("invalid")).toBe("error")
    expect(modelfileTone("conflict")).toBe("error")
    expect(modelfileTone("disabled")).toBe("off")
  })
})

/** The shared wording a failure falls back to, as a stand-in that says
 *  which failure it was given (the hook passes `describeProblem`). */
const described = (failure: ModelfilesCallFailure, name: string) => ({
  title: `described ${name}`,
  detail: "",
  technical: `HTTP ${failure.status}`,
  remedy: "restart" as const,
})
type Described = ReturnType<typeof described>

function mixedState(): {
  state: ModelfilesState<Described>
  entry: ModelfileEntry
} {
  const list = createModelfilesMock(modelfilesMixedSeed).list()
  const entry = list.files.find((file) => file.name === "old-experiment")
  if (!entry) throw new Error("fixture lost old-experiment")
  return {
    state: toggleStarted<Described>(
      { list, pending: new Set(), failures: new Map() },
      entry.file,
    ),
    entry,
  }
}

describe("the switch's outcome", () => {
  test("a 409 leaves the list as it is and says Couldn't enable x", () => {
    const { state, entry } = mixedState()
    expect(state.pending).toEqual(new Set([entry.file]))
    const next = toggleSettled(
      state,
      {
        entry,
        enabled: true,
        result: {
          ok: false,
          status: 409,
          error:
            '{"error":{"message":"old-experiment.Modelfile is already there."}}',
        },
      },
      described,
    )
    expect(next.list).toBe(state.list)
    expect(next.pending.size).toBe(0)
    expect(next.failures.get(entry.file)).toEqual({
      title: "Couldn't enable old-experiment",
      detail: "old-experiment.Modelfile is already there.",
      technical: "HTTP 409: old-experiment.Modelfile is already there.",
      remedy: "none",
    })
    // The next try clears it.
    expect(toggleStarted(next, entry.file).failures.size).toBe(0)
  })

  test("no answer, or no key, falls back to the shared problem wording", () => {
    for (const status of [0, 401]) {
      const { state, entry } = mixedState()
      const failure = { ok: false as const, status, error: "" }
      const next = toggleSettled(
        state,
        { entry, enabled: true, result: failure },
        described,
      )
      expect(next.list).toBe(state.list)
      expect(next.failures.get(entry.file)).toEqual(
        described(failure, "old-experiment"),
      )
    }
  })

  test("success replaces the entry at its old path", async () => {
    const { state, entry } = mixedState()
    const mock = createModelfilesMock(modelfilesMixedSeed)
    const reply = ModelfileEntry.parse(
      await (
        await mock.handle(put("old-experiment", { enabled: true }))
      )?.json(),
    )
    expect(reply.file).not.toBe(entry.file)
    const next = toggleSettled(
      state,
      { entry, enabled: true, result: { ok: true, data: reply } },
      described,
    )
    const before = state.list?.files ?? []
    const index = before.indexOf(entry)
    expect(next.list?.files[index]).toBe(reply)
    expect(next.list?.files).toHaveLength(before.length)
    expect(next.pending.size).toBe(0)
    expect(next.failures.size).toBe(0)
  })

  test("a GET that started before a saved switch can't overwrite it", async () => {
    const { state: initial, entry } = mixedState()
    const stale = initial.list
    if (!stale) throw new Error("no list")
    const mock = createModelfilesMock(modelfilesMixedSeed)
    const reply = ModelfileEntry.parse(
      await (
        await mock.handle(put("old-experiment", { enabled: true }))
      )?.json(),
    )

    const order = createListOrder()
    const get =
      Promise.withResolvers<ModelfilesCallResult<ModelfilesListResponse>>()
    const loading = loadModelfiles(order, () => get.promise)
    expect(order.loading()).toBe(true)

    let state: ModelfilesState<Described> = {
      ...initial,
      pending: new Set(),
    }
    const moved = await toggleModelfile<Described>(
      {
        order,
        put: () => Promise.resolve({ ok: true, data: reply }),
        update: (step) => {
          state = step(state)
        },
        describe: described,
      },
      entry,
      true,
    )
    expect(moved).toBe(reply.file)
    expect(state.list?.files).toContainEqual(reply)

    // The GET read the folder before the move: its answer is dropped.
    get.resolve({ ok: true, data: stale })
    expect(await loading).toBeNull()
    expect(order.loading()).toBe(false)

    // A GET after the switch counts.
    const fresh = mock.list()
    expect(
      await loadModelfiles(order, () =>
        Promise.resolve({ ok: true as const, data: fresh }),
      ),
    ).toEqual({ ok: true, data: fresh })
  })

  test("a refused switch leaves a GET under way to answer", async () => {
    const { state: initial, entry } = mixedState()
    const order = createListOrder()
    const get =
      Promise.withResolvers<ModelfilesCallResult<ModelfilesListResponse>>()
    const loading = loadModelfiles(order, () => get.promise)
    let state = initial
    const moved = await toggleModelfile<Described>(
      {
        order,
        put: () => Promise.resolve({ ok: false, status: 409, error: "" }),
        update: (step) => {
          state = step(state)
        },
        describe: described,
      },
      entry,
      true,
    )
    expect(moved).toBeNull()
    expect(state.failures.get(entry.file)?.title).toBe(
      "Couldn't enable old-experiment",
    )
    const list = createModelfilesMock(modelfilesMixedSeed).list()
    get.resolve({ ok: true, data: list })
    expect(await loading).toEqual({ ok: true, data: list })
  })
})

describe("the live stream's lifetime", () => {
  test("it follows the Models tab: shown until Settings says it was left", () => {
    expect(modelsShown()).toBe(true)
    const changes: Array<boolean> = []
    const unsubscribe = subscribeModelsShown(() => changes.push(modelsShown()))
    try {
      setModelsShown(false)
      setModelsShown(false)
      setModelsShown(true)
      setModelsShown(true)
      expect(changes).toEqual([false, true])
    } finally {
      unsubscribe()
      setModelsShown(true)
    }
    setModelsShown(false)
    expect(changes).toEqual([false, true])
    setModelsShown(true)
  })
})

// client.ts is webview code the root program's types can't check, so it
// loads untyped and is described here by the slice this file uses.
interface ClientSlice {
  subscribeModelfileEvents: (handlers: {
    onChanged: (list: unknown) => void
    onOpen?: () => void
  }) => Promise<{ close: () => void }>
}
const SHELL_SRC = "../shell/src"
const { subscribeModelfileEvents } = (await import(
  `${SHELL_SRC}/proxy/client`
)) as ClientSlice

describe("live updates", () => {
  const savedFetch = globalThis.fetch
  const cleanups: Array<() => void> = []
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup()
    globalThis.fetch = savedFetch
  })

  test("a modelfiles.changed frame delivers the whole folder; other events don't", async () => {
    const next = createModelfilesMock(modelfilesMixedSeed).list("deep-think")
    const encoder = new TextEncoder()
    const frames = [
      `event: auth.changed\ndata: {"state":"authenticated"}\n\n`,
      `event: modelfiles.changed\ndata: {not json\n\n`,
      `event: modelfiles.changed\ndata: ${JSON.stringify(next)}\n\n`,
    ]
    globalThis.fetch = Object.assign(
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                for (const frame of frames)
                  controller.enqueue(encoder.encode(frame))
              },
            }),
            { headers: { "content-type": "text/event-stream" } },
          ),
        ),
      { preconnect: savedFetch.preconnect },
    )

    const received: Array<unknown> = []
    const delivered = Promise.withResolvers<undefined>()
    const subscription = await subscribeModelfileEvents({
      onChanged: (list) => {
        received.push(list)
        delivered.resolve(undefined)
      },
    })
    cleanups.push(() => subscription.close())
    await delivered.promise
    expect(received).toEqual([next])
  })
})
