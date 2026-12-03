import { afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import consola from "consola"

import type { Model } from "~/services/copilot/get-models"

import {
  __setContextLookupForTests,
  chooseContextModel,
  contextWindowOf,
  lookUpContextWindows,
} from "~/lib/models/modelfile-context"

function model(
  id: string,
  limits: { max_context_window_tokens?: number; max_prompt_tokens?: number },
): Model {
  return {
    capabilities: {
      family: id,
      limits,
      object: "model_capabilities",
      supports: {},
      tokenizer: "o200k_base",
      type: "chat",
    },
    id,
    model_picker_enabled: true,
    name: id,
    object: "model",
    preview: false,
    vendor: "test",
    version: "1",
  }
}

const OPUS = model("claude-opus-4.7", { max_context_window_tokens: 200_000 })
const OPUS_1M = model("claude-opus-4.7-1m", {
  max_context_window_tokens: 1_000_000,
})
const OPUS_1M_INTERNAL = model("claude-opus-4.7-1m-internal", {
  max_context_window_tokens: 1_000_000,
})
const OPUS_HIGH = model("claude-opus-4.7-high", {
  max_context_window_tokens: 2_000_000,
})
const BLANK = model("mystery", {})
const BLANK_1M = model("mystery-1m", {})

afterEach(() => {
  __setContextLookupForTests(undefined)
})

describe("contextWindowOf", () => {
  test("prefers the stated window, then the prompt limit", () => {
    expect(contextWindowOf(OPUS)).toBe(200_000)
    expect(contextWindowOf(model("p", { max_prompt_tokens: 64_000 }))).toBe(
      64_000,
    )
    expect(contextWindowOf(BLANK)).toBeUndefined()
  })
})

describe("chooseContextModel", () => {
  const catalog = [OPUS, OPUS_HIGH, OPUS_1M_INTERNAL, OPUS_1M]

  test("keeps FROM when its window is large enough", () => {
    expect(chooseContextModel(OPUS, 200_000, catalog)).toEqual({
      status: "ok",
      model: OPUS,
    })
    expect(chooseContextModel(OPUS, 4096, catalog)).toEqual({
      status: "ok",
      model: OPUS,
    })
  })

  test("moves to the first long-context variant large enough", () => {
    expect(chooseContextModel(OPUS, 1_000_000, catalog)).toEqual({
      status: "ok",
      model: OPUS_1M_INTERNAL,
    })
  })

  test("ignores effort variants, whatever their window", () => {
    expect(chooseContextModel(OPUS, 1_500_000, catalog)).toEqual({
      status: "too-small",
      largest: 1_000_000,
    })
  })

  test("is too small when no candidate fits and every window is known", () => {
    expect(chooseContextModel(OPUS, 300_000, [OPUS])).toEqual({
      status: "too-small",
      largest: 200_000,
    })
  })

  test("is unknown when nothing known fits and a window is missing", () => {
    expect(chooseContextModel(BLANK, 1000, [BLANK, BLANK_1M])).toEqual({
      status: "unknown",
      unknownIds: ["mystery", "mystery-1m"],
    })
  })

  test("a known window that fits wins over an unknown one", () => {
    const fits = model("mystery-2m", { max_context_window_tokens: 2_000_000 })
    expect(chooseContextModel(BLANK, 1_000_000, [BLANK, fits])).toEqual({
      status: "ok",
      model: fits,
    })
  })
})

describe("lookUpContextWindows", () => {
  test("does nothing when no window is missing", async () => {
    const refreshCatalog = mock(() => Promise.resolve())
    const anthropicWindow = mock(() => Promise.resolve(1_000_000))
    __setContextLookupForTests({ refreshCatalog, anthropicWindow })

    await lookUpContextWindows(() => [])

    expect(refreshCatalog).not.toHaveBeenCalled()
    expect(anthropicWindow).not.toHaveBeenCalled()
  })

  test("refreshes the catalog first and stops when that fills the gap", async () => {
    let unknown = ["mystery"]
    const refreshCatalog = mock(() => {
      unknown = []
      return Promise.resolve()
    })
    const anthropicWindow = mock(() => Promise.resolve(1_000_000))
    __setContextLookupForTests({ refreshCatalog, anthropicWindow })

    await lookUpContextWindows(() => unknown)

    expect(refreshCatalog).toHaveBeenCalledTimes(1)
    expect(anthropicWindow).not.toHaveBeenCalled()
  })

  test("asks the provider for what the catalog still leaves blank", async () => {
    const anthropicWindow = mock(() => Promise.resolve(1_000_000))
    __setContextLookupForTests({
      refreshCatalog: () => Promise.resolve(),
      anthropicWindow,
    })

    await lookUpContextWindows(() =>
      contextWindowOf(BLANK) === undefined ? ["mystery"] : [],
    )

    expect(anthropicWindow).toHaveBeenCalledWith("mystery")
    expect(contextWindowOf(BLANK)).toBe(1_000_000)
  })

  test("refreshes the catalog at most once a minute", async () => {
    let now = 0
    const refreshCatalog = mock(() => Promise.resolve())
    __setContextLookupForTests({
      refreshCatalog,
      anthropicWindow: () => Promise.resolve(undefined),
      now: () => now,
    })

    await lookUpContextWindows(() => ["mystery"])
    now = 59_999
    await lookUpContextWindows(() => ["mystery"])
    expect(refreshCatalog).toHaveBeenCalledTimes(1)
    now = 60_000
    await lookUpContextWindows(() => ["mystery"])
    expect(refreshCatalog).toHaveBeenCalledTimes(2)
  })

  test("doesn't ask a provider again for ten minutes after it had no answer", async () => {
    let now = 0
    const anthropicWindow = mock(() => Promise.resolve(undefined))
    __setContextLookupForTests({
      refreshCatalog: () => Promise.resolve(),
      anthropicWindow,
      now: () => now,
    })

    await lookUpContextWindows(() => ["mystery"])
    now = 9 * 60_000
    await lookUpContextWindows(() => ["mystery"])
    expect(anthropicWindow).toHaveBeenCalledTimes(1)
    now = 10 * 60_000
    await lookUpContextWindows(() => ["mystery"])
    expect(anthropicWindow).toHaveBeenCalledTimes(2)
  })

  test("a failed catalog refresh still lets the provider be asked", async () => {
    const anthropicWindow = mock(() => Promise.resolve(500_000))
    __setContextLookupForTests({
      refreshCatalog: () => Promise.reject(new Error("offline")),
      anthropicWindow,
    })
    // The preload restores the spy.
    const silent = Object.assign(() => {}, { raw: () => {} })
    const warn = spyOn(consola, "warn").mockImplementation(silent)

    await lookUpContextWindows(() => ["mystery"])

    expect(warn).toHaveBeenCalledTimes(1)
    expect(anthropicWindow).toHaveBeenCalledWith("mystery")
  })
})
