import { afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import consola from "consola"
import fs from "node:fs"
import path from "node:path"

import type { Model } from "~/services/copilot/get-models"

import { getConfig, writeConfig } from "~/lib/config/config"
import {
  __setContextLookupForTests,
  chooseContextModel,
  contextLookupIds,
  contextWindowOf,
  lookUpContextWindows,
} from "~/lib/models/modelfile-context"
import { PATHS } from "~/lib/platform/paths"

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
const BLANK_1M_OF_OPUS = model("claude-opus-4.7-1m", {})
const BLANK_1M = model("mystery-1m", {})

const originalFetch = globalThis.fetch
const originalConfig = getConfig()
const originalAnthropicApiKey = process.env.ANTHROPIC_API_KEY

afterEach(() => {
  __setContextLookupForTests(undefined)
  globalThis.fetch = originalFetch
  writeConfig(originalConfig)
  if (originalAnthropicApiKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY
  } else {
    process.env.ANTHROPIC_API_KEY = originalAnthropicApiKey
  }
})

describe("contextWindowOf", () => {
  test("takes the lower of the window and the prompt limit", () => {
    expect(
      contextWindowOf(
        model("w", {
          max_context_window_tokens: 1_000_000,
          max_prompt_tokens: 936_000,
        }),
      ),
    ).toBe(936_000)
    expect(
      contextWindowOf(
        model("w", {
          max_context_window_tokens: 200_000,
          max_prompt_tokens: 400_000,
        }),
      ),
    ).toBe(200_000)
  })

  test("uses whichever of the window and the prompt limit is stated", () => {
    expect(contextWindowOf(OPUS)).toBe(200_000)
    expect(contextWindowOf(model("p", { max_prompt_tokens: 64_000 }))).toBe(
      64_000,
    )
    expect(contextWindowOf(BLANK)).toBeUndefined()
  })
})

describe("chooseContextModel", () => {
  // The plain variant comes first: the -internal one still wins the tie.
  const catalog = [OPUS, OPUS_HIGH, OPUS_1M, OPUS_1M_INTERNAL]

  test("keeps FROM when its window is large enough", () => {
    expect(chooseContextModel(OPUS, 200_000, { models: catalog })).toEqual({
      status: "ok",
      model: OPUS,
    })
    expect(chooseContextModel(OPUS, 4096, { models: catalog })).toEqual({
      status: "ok",
      model: OPUS,
    })
  })

  test("moves to a long-context variant large enough, -internal on a tie", () => {
    expect(chooseContextModel(OPUS, 1_000_000, { models: catalog })).toEqual({
      status: "ok",
      model: OPUS_1M_INTERNAL,
    })
  })

  test("ignores effort variants, whatever their window", () => {
    expect(chooseContextModel(OPUS, 1_500_000, { models: catalog })).toEqual({
      status: "too-small",
      largest: 1_000_000,
    })
  })

  test("is too small when no candidate fits and every window is known", () => {
    expect(chooseContextModel(OPUS, 300_000, { models: [OPUS] })).toEqual({
      status: "too-small",
      largest: 200_000,
    })
  })

  test("is unknown when nothing known fits and a window is missing", () => {
    expect(
      chooseContextModel(BLANK, 1000, { models: [BLANK, BLANK_1M] }),
    ).toEqual({
      status: "unknown",
      unknownIds: ["mystery", "mystery-1m"],
    })
  })

  test("a known window that fits wins over an unknown one", () => {
    const fits = model("mystery-2m", { max_context_window_tokens: 2_000_000 })
    expect(
      chooseContextModel(BLANK, 1_000_000, { models: [BLANK, fits] }),
    ).toEqual({
      status: "ok",
      model: fits,
    })
  })
})

describe("chooseContextModel's candidates", () => {
  test("picks the smallest variant that fits, whatever order they're in", () => {
    const opus2m = model("claude-opus-4.7-2m", {
      max_context_window_tokens: 2_000_000,
    })
    for (const models of [
      [OPUS, opus2m, OPUS_1M],
      [OPUS, OPUS_1M, opus2m],
    ]) {
      expect(chooseContextModel(OPUS, 500_000, { models })).toEqual({
        status: "ok",
        model: OPUS_1M,
      })
    }
  })

  test("skips a variant that isn't a chat model when no endpoint is given", () => {
    const embed = {
      ...OPUS_1M,
      capabilities: { ...OPUS_1M.capabilities, type: "embeddings" },
    }
    expect(
      chooseContextModel(OPUS, 1_000_000, { models: [OPUS, embed] }),
    ).toEqual({ status: "too-small", largest: 200_000 })
  })

  test("skips a variant that isn't a chat model or lacks the endpoint", () => {
    const embed = {
      ...OPUS_1M,
      capabilities: { ...OPUS_1M.capabilities, type: "embeddings" },
    }
    const chatOnly = {
      ...OPUS_1M_INTERNAL,
      supported_endpoints: ["/chat/completions"],
    }
    expect(
      chooseContextModel(OPUS, 1_000_000, {
        models: [OPUS, embed, chatOnly],
        endpoint: "/v1/messages",
      }),
    ).toEqual({ status: "too-small", largest: 200_000 })
  })
})

describe("contextLookupIds", () => {
  const BLANK_FROM = model("claude-blank", {})
  const KNOWN_1M = model("claude-blank-1m", {
    max_context_window_tokens: 1_000_000,
  })

  test("asks about FROM when its window is blank, though a variant fits", () => {
    expect(
      contextLookupIds(BLANK_FROM, 200_000, [BLANK_FROM, KNOWN_1M]),
    ).toEqual(["claude-blank"])
  })

  test("asks about nothing when FROM's window is known", () => {
    expect(contextLookupIds(OPUS, 1_000_000, [OPUS, OPUS_1M])).toEqual([])
  })

  test("asks about every blank candidate when nothing known fits", () => {
    expect(contextLookupIds(OPUS, 1_000_000, [OPUS, BLANK_1M_OF_OPUS])).toEqual(
      ["claude-opus-4.7-1m"],
    )
  })
})

describe("lookUpContextWindows", () => {
  test("asks the provider once for an id many requests want at once", async () => {
    const { promise, resolve } = Promise.withResolvers<number | undefined>()
    const anthropicWindow = mock(() => promise)
    __setContextLookupForTests({
      refreshCatalog: () => Promise.resolve(),
      anthropicWindow,
    })

    const first = lookUpContextWindows(() => ["mystery"])
    const second = lookUpContextWindows(() => ["mystery"])
    await Bun.sleep(0)
    resolve(1_000_000)
    await Promise.all([first, second])

    expect(anthropicWindow).toHaveBeenCalledTimes(1)
  })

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
    let now = 1_000_000
    const refreshCatalog = mock(() => Promise.resolve())
    __setContextLookupForTests({
      refreshCatalog,
      anthropicWindow: () => Promise.resolve(undefined),
      now: () => now,
    })

    await lookUpContextWindows(() => ["mystery"])
    now = 1_059_999
    await lookUpContextWindows(() => ["mystery"])
    expect(refreshCatalog).toHaveBeenCalledTimes(1)
    now = 1_060_000
    await lookUpContextWindows(() => ["mystery"])
    expect(refreshCatalog).toHaveBeenCalledTimes(2)
  })

  test("doesn't ask a provider again for ten minutes after it had no answer", async () => {
    let now = 1_000_000
    const anthropicWindow = mock(() => Promise.resolve(undefined))
    __setContextLookupForTests({
      refreshCatalog: () => Promise.resolve(),
      anthropicWindow,
      now: () => now,
    })

    await lookUpContextWindows(() => ["mystery"])
    now = 1_000_000 + 9 * 60_000
    await lookUpContextWindows(() => ["mystery"])
    expect(anthropicWindow).toHaveBeenCalledTimes(1)
    now = 1_000_000 + 10 * 60_000
    await lookUpContextWindows(() => ["mystery"])
    expect(anthropicWindow).toHaveBeenCalledTimes(2)
  })

  test("a lookup during a catalog refresh waits for that refresh", async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>()
    let unknown = ["mystery"]
    const refreshCatalog = mock(() =>
      promise.then(() => {
        unknown = []
      }),
    )
    const anthropicWindow = mock(() => Promise.resolve(1_000_000))
    __setContextLookupForTests({
      refreshCatalog,
      anthropicWindow,
      now: () => 1_000_000,
    })

    const first = lookUpContextWindows(() => unknown)
    const second = lookUpContextWindows(() => unknown)
    await Bun.sleep(0)
    expect(anthropicWindow).not.toHaveBeenCalled()
    resolve(undefined)
    await Promise.all([first, second])

    expect(refreshCatalog).toHaveBeenCalledTimes(1)
    expect(anthropicWindow).not.toHaveBeenCalled()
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

function stubFetch(
  answer: () => Promise<Response>,
): Array<{ url: string; headers: Headers }> {
  const calls: Array<{ url: string; headers: Headers }> = []
  globalThis.fetch = Object.assign(
    (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: input instanceof Request ? input.url : input.toString(),
        headers: new Headers(init?.headers),
      })
      return answer()
    },
    { preconnect: originalFetch.preconnect },
  )
  return calls
}

function json(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(Response.json(body, { status }))
}

/** Uses the real Anthropic lookup; only the catalog refresh and clock are
 *  stubbed. */
function useRealLookup(now: () => number = () => 1_000_000): void {
  __setContextLookupForTests({ refreshCatalog: () => Promise.resolve(), now })
}

function configureKey(key: string | undefined): void {
  writeConfig({ ...originalConfig, anthropicApiKey: key })
}

async function lookUp(id: string): Promise<void> {
  await lookUpContextWindows(() => [id])
}

describe("anthropicWindow", () => {
  const OPUS_BLANK = model("claude-opus-4.7", {})

  test("doesn't ask about a model that isn't Claude", async () => {
    configureKey("configured-key")
    const calls = stubFetch(() => json({ max_input_tokens: 1_000_000 }))
    useRealLookup()

    await lookUp("mystery")

    expect(calls).toEqual([])
  })

  test("doesn't ask without a key", async () => {
    configureKey(undefined)
    delete process.env.ANTHROPIC_API_KEY
    const calls = stubFetch(() => json({ max_input_tokens: 1_000_000 }))
    useRealLookup()

    await lookUp("claude-opus-4.7")

    expect(calls).toEqual([])
    expect(contextWindowOf(OPUS_BLANK)).toBeUndefined()
  })

  test("doesn't ask with only ANTHROPIC_API_KEY in the environment", async () => {
    configureKey(undefined)
    process.env.ANTHROPIC_API_KEY = "env-key"
    const calls = stubFetch(() => json({ max_input_tokens: 1_000_000 }))
    useRealLookup()

    await lookUp("claude-opus-4.7")

    expect(calls).toEqual([])
    expect(contextWindowOf(OPUS_BLANK)).toBeUndefined()
  })

  test("asks with the key saved in Maximal's secrets file, not the environment's", async () => {
    configureKey(undefined)
    process.env.ANTHROPIC_API_KEY = "env-key"
    const dir = path.join(PATHS.APP_DIR, "secrets")
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path.join(dir, "anthropic")
    fs.writeFileSync(file, "file-key\n", { mode: 0o600 })
    try {
      const calls = stubFetch(() => json({ max_input_tokens: 1_000_000 }))
      useRealLookup()

      await lookUp("claude-opus-4.7")

      expect(calls[0]?.headers.get("x-api-key")).toBe("file-key")
    } finally {
      fs.rmSync(file, { force: true })
    }
  })

  test("asks Anthropic once with the configured key and learns the window", async () => {
    configureKey("configured-key")
    process.env.ANTHROPIC_API_KEY = "env-key"
    const calls = stubFetch(() => json({ max_input_tokens: 1_000_000 }))
    useRealLookup()

    await lookUp("claude-opus-4.7")

    expect(calls.map(({ url }) => url)).toEqual([
      "https://api.anthropic.com/v1/models/claude-opus-4-7",
    ])
    expect(calls[0]?.headers.get("x-api-key")).toBe("configured-key")
    expect(calls[0]?.headers.get("anthropic-version")).toBeString()
    expect(contextWindowOf(OPUS_BLANK)).toBe(1_000_000)
  })

  test.each([
    ["a 404", () => json({ error: "not found" }, 404)],
    ["a window of 0", () => json({ max_input_tokens: 0 })],
    ["a window that isn't a number", () => json({ max_input_tokens: "1m" })],
    ["no window", () => json({ id: "claude-opus-4-7" })],
  ])(
    "learns nothing from %s and doesn't ask again for ten minutes",
    async (_label, answer) => {
      configureKey("configured-key")
      const calls = stubFetch(answer)
      let now = 1_000_000
      useRealLookup(() => now)

      await lookUp("claude-opus-4.7")
      expect(contextWindowOf(OPUS_BLANK)).toBeUndefined()
      now += 9 * 60_000
      await lookUp("claude-opus-4.7")

      expect(calls).toHaveLength(1)
    },
  )

  test("a request that fails still resolves, learning nothing", async () => {
    configureKey("configured-key")
    const calls = stubFetch(() => Promise.reject(new Error("offline")))
    useRealLookup()

    await lookUp("claude-opus-4.7")

    expect(calls).toHaveLength(1)
    expect(contextWindowOf(OPUS_BLANK)).toBeUndefined()
  })
})
