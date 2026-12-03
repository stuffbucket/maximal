import { afterEach, beforeEach, describe, expect, test } from "bun:test"

import type { AnthropicMessagesPayload } from "~/lib/models/anthropic-types"

import { getConfig, writeConfig } from "~/lib/config/config"
import { pickCopilotVariantId } from "~/lib/models/anthropic-id-rewrite"
import { toMessagesEffort } from "~/lib/models/reasoning-effort"
import { state } from "~/lib/runtime-state/state"
import { prepareMessagesApiPayload } from "~/routes/messages/preprocess"
import { translateAnthropicMessagesToResponsesPayload } from "~/routes/messages/responses-translation"

// Pins how /v1/messages chooses reasoning effort. The client's
// `output_config.effort` wins; without one, the per-model config is the
// default ("medium" when unset). Either way the value becomes the level nearest
// to it that the model supports (the lower one on a tie). Native Messages also
// raises none/minimal to low, which Anthropic's effort does not take.

type ClientEffort = NonNullable<
  AnthropicMessagesPayload["output_config"]
>["effort"]
type ConfigEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh"
type Supported = Array<string> | undefined
type SelectedModel = Parameters<typeof prepareMessagesApiPayload>[1]

const MODEL = "test-effort-matrix"

const CLIENT_EFFORTS: Array<ClientEffort> = [
  undefined,
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]

const CLIENT_THINKING: Array<AnthropicMessagesPayload["thinking"]> = [
  undefined,
  { type: "adaptive" },
  { type: "enabled", budget_tokens: 1024 },
]

const CONFIG_EFFORTS: Array<ConfigEffort | undefined> = [
  undefined,
  "none",
  "low",
  "xhigh",
]

const LMH = ["low", "medium", "high"]
const LM = ["low", "medium"]
const MH = ["medium", "high"]
const ALL_LEVELS = ["low", "medium", "high", "xhigh", "max"]

function sentByClient(effort: ClientEffort) {
  return effort ? { effort } : undefined
}

function request(
  effort: ClientEffort,
  extra: Partial<AnthropicMessagesPayload> = {},
): AnthropicMessagesPayload {
  return {
    model: MODEL,
    max_tokens: 64,
    messages: [{ role: "user", content: "hello" }],
    ...(effort ? { output_config: sentByClient(effort) } : {}),
    ...extra,
  }
}

function adaptiveModel(supported: Supported, adaptive = true): SelectedModel {
  return {
    id: MODEL,
    capabilities: {
      supports: {
        adaptive_thinking: adaptive,
        ...(supported ? { reasoning_effort: supported } : {}),
      },
    },
  } as never
}

let saved: {
  config: ReturnType<typeof getConfig>
  models: typeof state.models
}

/** Snapshot config and catalog before each test, put them back after. */
function restoreAfterEach(): void {
  beforeEach(() => {
    saved = { config: getConfig(), models: state.models }
  })
  afterEach(() => {
    writeConfig(saved.config)
    state.models = saved.models
  })
}

function setConfigEffort(effort: ConfigEffort | undefined): void {
  const efforts = Object.fromEntries(
    Object.entries(saved.config.modelReasoningEfforts ?? {}).filter(
      ([model]) => model !== MODEL,
    ),
  )
  if (effort) efforts[MODEL] = effort
  writeConfig({ ...saved.config, modelReasoningEfforts: efforts })
}

function setCatalogLevels(supported: Supported): void {
  state.models = {
    object: "list",
    data: [adaptiveModel(supported)],
  } as never
}

function nativeEffort(
  effort: ClientEffort,
  thinking: AnthropicMessagesPayload["thinking"],
  supported: Supported,
): string {
  const payload = request(effort, thinking ? { thinking } : {})
  prepareMessagesApiPayload(payload, adaptiveModel(supported))
  return JSON.stringify(payload.output_config)
}

function responsesEffort(effort: ClientEffort): string | undefined {
  const result = translateAnthropicMessagesToResponsesPayload(request(effort))
  return result.reasoning?.effort ?? undefined
}

describe("/v1/messages native effort", () => {
  restoreAfterEach()

  // Native Messages on an adaptive-thinking model, no effort from the client:
  // the config default, translated.
  describe("native Messages, no client effort: config default", () => {
    const rows: Array<[ConfigEffort | undefined, Supported, string]> = [
      [undefined, undefined, "medium"],
      ["none", undefined, "low"],
      ["minimal", undefined, "low"],
      ["low", undefined, "low"],
      ["medium", undefined, "medium"],
      ["high", undefined, "high"],
      ["xhigh", undefined, "xhigh"],
      [undefined, LMH, "medium"],
      ["none", LMH, "low"],
      ["minimal", LMH, "low"],
      ["low", LMH, "low"],
      ["medium", LMH, "medium"],
      ["high", LMH, "high"],
      ["xhigh", LMH, "high"],
      [undefined, LM, "medium"],
      ["none", LM, "low"],
      ["minimal", LM, "low"],
      ["low", LM, "low"],
      ["medium", LM, "medium"],
      ["high", LM, "medium"],
      ["xhigh", LM, "medium"],
      [undefined, MH, "medium"],
      ["none", MH, "medium"],
      ["low", MH, "medium"],
      ["xhigh", MH, "high"],
    ]

    test.each(rows)(
      "config %p, supported %p sends %p",
      (configEffort, supported, sent) => {
        setConfigEffort(configEffort)
        const actual = CLIENT_THINKING.map((thinking) =>
          nativeEffort(undefined, thinking, supported),
        )
        expect(actual).toEqual(
          CLIENT_THINKING.map(() => JSON.stringify({ effort: sent })),
        )
      },
    )
  })

  // Native Messages on an adaptive-thinking model, effort from the client: the
  // client's level, translated; config and thinking settings don't change it.
  describe("native Messages, client effort: honored", () => {
    const rows: Array<[ClientEffort, Supported, string]> = [
      ["low", undefined, "low"],
      ["medium", undefined, "medium"],
      ["high", undefined, "high"],
      ["xhigh", undefined, "xhigh"],
      ["max", undefined, "max"],
      ["low", LMH, "low"],
      ["medium", LMH, "medium"],
      ["high", LMH, "high"],
      ["xhigh", LMH, "high"],
      ["max", LMH, "high"],
      ["low", LM, "low"],
      ["medium", LM, "medium"],
      ["high", LM, "medium"],
      ["xhigh", LM, "medium"],
      ["max", LM, "medium"],
      ["low", MH, "medium"],
      ["medium", MH, "medium"],
      ["high", MH, "high"],
      ["xhigh", MH, "high"],
      ["max", MH, "high"],
      ["low", ALL_LEVELS, "low"],
      ["medium", ALL_LEVELS, "medium"],
      ["high", ALL_LEVELS, "high"],
      ["xhigh", ALL_LEVELS, "xhigh"],
      ["max", ALL_LEVELS, "max"],
    ]

    test.each(rows)(
      "client %p, supported %p sends %p for every config and thinking",
      (effort, supported, sent) => {
        const actual: Array<string> = []
        const expected: Array<string> = []
        for (const configEffort of CONFIG_EFFORTS) {
          setConfigEffort(configEffort)
          for (const thinking of CLIENT_THINKING) {
            const label = `config ${configEffort ?? "-"} / thinking ${thinking?.type ?? "-"}`
            actual.push(
              `${label}: ${nativeEffort(effort, thinking, supported)}`,
            )
            expected.push(`${label}: ${JSON.stringify({ effort: sent })}`)
          }
        }
        expect(actual).toEqual(expected)
      },
    )
  })

  // When adaptive thinking doesn't apply, Maximal leaves `output_config` as
  // the client sent it. `tool_choice: auto` is the control: effort applies.
  describe("native Messages: when output_config passes through untouched", () => {
    const cases: Array<{
      name: string
      extra: Partial<AnthropicMessagesPayload>
      model: SelectedModel
      untouched: boolean
    }> = [
      { name: "no model info", extra: {}, model: undefined, untouched: true },
      {
        name: "model without adaptive thinking",
        extra: {},
        model: adaptiveModel(undefined, false),
        untouched: true,
      },
      {
        name: "client disables thinking",
        extra: { thinking: { type: "disabled" } },
        model: adaptiveModel(undefined),
        untouched: true,
      },
      {
        name: "tool_choice any",
        extra: { tool_choice: { type: "any" } },
        model: adaptiveModel(undefined),
        untouched: true,
      },
      {
        name: "tool_choice tool",
        extra: { tool_choice: { type: "tool", name: "x" } },
        model: adaptiveModel(undefined),
        untouched: true,
      },
      {
        name: "tool_choice auto (control)",
        extra: { tool_choice: { type: "auto" } },
        model: adaptiveModel(undefined),
        untouched: false,
      },
    ]

    test.each(cases)(
      "$name: untouched = $untouched",
      ({ extra, model, untouched }) => {
        setConfigEffort("medium")
        const actual: Array<string> = []
        const expected: Array<string> = []
        for (const effort of CLIENT_EFFORTS) {
          const payload = request(effort, extra)
          prepareMessagesApiPayload(payload, model)
          const want =
            untouched ?
              sentByClient(effort)
            : (sentByClient(effort) ?? { effort: "medium" })
          const label = `client ${effort ?? "-"}`
          actual.push(`${label}: ${JSON.stringify(payload.output_config)}`)
          expected.push(`${label}: ${JSON.stringify(want)}`)
        }
        expect(actual).toEqual(expected)
      },
    )
  })
})

describe("/v1/messages effort translated to Responses", () => {
  restoreAfterEach()

  // Messages translated to Responses (non-Claude models through Claude Code):
  // the client's effort, else the config default; translated to the levels
  // the catalog lists for the model, as is when it lists none.
  describe("Messages translated to Responses", () => {
    const rows: Array<{
      config: ConfigEffort | undefined
      client: ClientEffort
      catalog: Supported
      sent: string
    }> = [
      {
        config: undefined,
        client: undefined,
        catalog: undefined,
        sent: "medium",
      },
      { config: "none", client: undefined, catalog: undefined, sent: "none" },
      {
        config: "minimal",
        client: undefined,
        catalog: undefined,
        sent: "minimal",
      },
      { config: "low", client: undefined, catalog: undefined, sent: "low" },
      {
        config: "medium",
        client: undefined,
        catalog: undefined,
        sent: "medium",
      },
      { config: "xhigh", client: undefined, catalog: undefined, sent: "xhigh" },
      { config: "none", client: "low", catalog: undefined, sent: "low" },
      { config: "none", client: "medium", catalog: undefined, sent: "medium" },
      { config: "none", client: "high", catalog: undefined, sent: "high" },
      { config: "none", client: "xhigh", catalog: undefined, sent: "xhigh" },
      { config: "none", client: "max", catalog: undefined, sent: "max" },
      { config: undefined, client: undefined, catalog: LMH, sent: "medium" },
      { config: "none", client: undefined, catalog: LMH, sent: "low" },
      { config: "xhigh", client: undefined, catalog: LMH, sent: "high" },
      { config: "none", client: "max", catalog: LMH, sent: "high" },
      { config: "none", client: "xhigh", catalog: LMH, sent: "high" },
      { config: "none", client: "low", catalog: MH, sent: "medium" },
      {
        config: "none",
        client: undefined,
        catalog: ["none", ...ALL_LEVELS],
        sent: "none",
      },
      {
        config: "none",
        client: "max",
        catalog: ["none", ...ALL_LEVELS],
        sent: "max",
      },
    ]

    test.each(rows)(
      "config $config, client $client, catalog $catalog sends $sent",
      ({ config, client, catalog, sent }) => {
        setConfigEffort(config)
        setCatalogLevels(catalog)
        expect(responsesEffort(client)).toBe(sent)
      },
    )
  })
})

// A Modelfile's effort comes beside the payload, not in it, and wins over the
// client's and the config default where effort is set. Native Messages raises
// none/minimal to low, then sends the nearest level the model supports; when
// adaptive thinking is skipped it sets no effort at all.
describe("Modelfile effort", () => {
  restoreAfterEach()

  describe("toMessagesEffort", () => {
    const rows: Array<[ConfigEffort, string]> = [
      ["none", "low"],
      ["minimal", "low"],
      ["low", "low"],
      ["medium", "medium"],
      ["high", "high"],
      ["xhigh", "xhigh"],
    ]

    test.each(rows)("%p becomes %p", (effort, expected) => {
      expect(toMessagesEffort(effort)).toBe(expected as never)
    })
  })

  // Clients not bound by the types send none/minimal too: the same floor.
  test.each(["none", "minimal"] as const)(
    "untyped client effort %p on a model with no supported list sends low",
    (effort) => {
      const payload = request(undefined, { output_config: { effort } })
      prepareMessagesApiPayload(payload, adaptiveModel(undefined))
      expect(payload.output_config).toEqual({ effort: "low" })
    },
  )

  const rows: Array<[ConfigEffort, Supported, string]> = [
    ["none", undefined, "low"],
    ["minimal", undefined, "low"],
    ["low", undefined, "low"],
    ["medium", undefined, "medium"],
    ["high", undefined, "high"],
    ["xhigh", undefined, "xhigh"],
    ["none", LMH, "low"],
    ["minimal", LMH, "low"],
    ["low", LMH, "low"],
    ["medium", LMH, "medium"],
    ["high", LMH, "high"],
    ["xhigh", LMH, "high"],
    ["none", MH, "medium"],
    ["minimal", MH, "medium"],
    ["low", MH, "medium"],
    ["medium", MH, "medium"],
    ["high", MH, "high"],
    ["xhigh", MH, "high"],
  ]

  test.each(rows)(
    "Modelfile %p, supported %p sends %p for every client effort and config",
    (modelfileEffort, supported, sentEffort) => {
      const actual: Array<string> = []
      const expected: Array<string> = []
      for (const configEffort of CONFIG_EFFORTS) {
        setConfigEffort(configEffort)
        for (const client of CLIENT_EFFORTS) {
          const payload = request(client)
          prepareMessagesApiPayload(
            payload,
            adaptiveModel(supported),
            modelfileEffort,
          )
          const label = `config ${configEffort ?? "-"} / client ${client ?? "-"}`
          actual.push(`${label}: ${JSON.stringify(payload.output_config)}`)
          expected.push(`${label}: ${JSON.stringify({ effort: sentEffort })}`)
        }
      }
      expect(actual).toEqual(expected)
    },
  )

  // Where adaptive thinking is skipped, a client effort is replaced by the
  // Modelfile's (none/minimal → low, then the nearest supported level); with no
  // client effort, none is added.
  describe("native Messages, adaptive thinking skipped", () => {
    const cases: Array<{
      name: string
      extra: Partial<AnthropicMessagesPayload>
      model: SelectedModel
      sent: Record<"none" | "minimal" | "xhigh", string>
    }> = [
      {
        name: "no model info",
        extra: {},
        model: undefined,
        sent: { none: "low", minimal: "low", xhigh: "xhigh" },
      },
      {
        name: "model without adaptive thinking",
        extra: {},
        model: adaptiveModel(LMH, false),
        sent: { none: "low", minimal: "low", xhigh: "high" },
      },
      {
        name: "client disables thinking",
        extra: { thinking: { type: "disabled" } },
        model: adaptiveModel(LMH),
        sent: { none: "low", minimal: "low", xhigh: "high" },
      },
      {
        name: "tool_choice any",
        extra: { tool_choice: { type: "any" } },
        model: adaptiveModel(LMH),
        sent: { none: "low", minimal: "low", xhigh: "high" },
      },
      {
        name: "tool_choice tool",
        extra: { tool_choice: { type: "tool", name: "x" } },
        model: adaptiveModel(LMH),
        sent: { none: "low", minimal: "low", xhigh: "high" },
      },
    ]

    test.each(cases)(
      "$name: the Modelfile's effort replaces a client effort, none is added",
      ({ extra, model, sent }) => {
        const actual: Array<string> = []
        const expected: Array<string> = []
        for (const modelfileEffort of ["none", "minimal", "xhigh"] as const) {
          for (const client of CLIENT_EFFORTS) {
            const payload = request(client, extra)
            prepareMessagesApiPayload(payload, model, modelfileEffort)
            const label = `Modelfile ${modelfileEffort} / client ${client ?? "-"}`
            actual.push(`${label}: ${JSON.stringify(payload.output_config)}`)
            const want = client ? { effort: sent[modelfileEffort] } : undefined
            expected.push(`${label}: ${JSON.stringify(want)}`)
          }
        }
        expect(actual).toEqual(expected)
      },
    )
  })

  // Messages translated to Responses: the Modelfile's level, moved to the
  // nearest one the catalog lists (as is when it lists none). none and minimal
  // stay when listed.
  describe("translated to Responses", () => {
    const rows: Array<{
      modelfile: ConfigEffort
      catalog: Supported
      sent: string
    }> = [
      { modelfile: "none", catalog: undefined, sent: "none" },
      { modelfile: "minimal", catalog: undefined, sent: "minimal" },
      { modelfile: "xhigh", catalog: undefined, sent: "xhigh" },
      { modelfile: "none", catalog: LMH, sent: "low" },
      { modelfile: "xhigh", catalog: LMH, sent: "high" },
      { modelfile: "low", catalog: MH, sent: "medium" },
      { modelfile: "none", catalog: ["none", ...ALL_LEVELS], sent: "none" },
      { modelfile: "minimal", catalog: ["none", ...ALL_LEVELS], sent: "none" },
      {
        modelfile: "minimal",
        catalog: ["minimal", ...ALL_LEVELS],
        sent: "minimal",
      },
    ]

    test.each(rows)(
      "Modelfile $modelfile, catalog $catalog sends $sent for every client effort and config",
      ({ modelfile, catalog, sent }) => {
        setCatalogLevels(catalog)
        const actual: Array<string> = []
        const expected: Array<string> = []
        for (const configEffort of CONFIG_EFFORTS) {
          setConfigEffort(configEffort)
          for (const client of CLIENT_EFFORTS) {
            const result = translateAnthropicMessagesToResponsesPayload(
              request(client),
              modelfile,
            )
            const label = `config ${configEffort ?? "-"} / client ${client ?? "-"}`
            actual.push(`${label}: ${result.reasoning?.effort}`)
            expected.push(`${label}: ${sent}`)
          }
        }
        expect(actual).toEqual(expected)
      },
    )
  })
})

// Before the payload is built, the client's effort can switch a Claude model
// to a Copilot variant id. Effort high/xhigh/max asks for `<id>-<effort>`;
// the 1M-context beta asks for `<id>-1m-internal`, then `<id>-1m`. The first
// candidate the catalog has wins, effort first; otherwise the id is kept.
describe("pickCopilotVariantId", () => {
  const BASE = "claude-opus-4.7"
  const ALL = [
    BASE,
    `${BASE}-high`,
    `${BASE}-xhigh`,
    `${BASE}-max`,
    `${BASE}-1m-internal`,
    `${BASE}-1m`,
  ]
  const ONLY_1M = [BASE, `${BASE}-1m`]
  const NONE = [BASE]

  const rows: Array<{
    effort: ClientEffort
    longContext: boolean
    known: Array<string>
    picked: string
  }> = [
    { effort: undefined, longContext: false, known: ALL, picked: BASE },
    { effort: "low", longContext: false, known: ALL, picked: BASE },
    { effort: "medium", longContext: false, known: ALL, picked: BASE },
    { effort: "high", longContext: false, known: ALL, picked: `${BASE}-high` },
    {
      effort: "xhigh",
      longContext: false,
      known: ALL,
      picked: `${BASE}-xhigh`,
    },
    { effort: "max", longContext: false, known: ALL, picked: `${BASE}-max` },
    {
      effort: undefined,
      longContext: true,
      known: ALL,
      picked: `${BASE}-1m-internal`,
    },
    {
      effort: "low",
      longContext: true,
      known: ALL,
      picked: `${BASE}-1m-internal`,
    },
    {
      effort: "medium",
      longContext: true,
      known: ALL,
      picked: `${BASE}-1m-internal`,
    },
    { effort: "high", longContext: true, known: ALL, picked: `${BASE}-high` },
    { effort: "xhigh", longContext: true, known: ALL, picked: `${BASE}-xhigh` },
    { effort: "max", longContext: true, known: ALL, picked: `${BASE}-max` },
    { effort: undefined, longContext: false, known: ONLY_1M, picked: BASE },
    { effort: "high", longContext: false, known: ONLY_1M, picked: BASE },
    {
      effort: undefined,
      longContext: true,
      known: ONLY_1M,
      picked: `${BASE}-1m`,
    },
    { effort: "high", longContext: true, known: ONLY_1M, picked: `${BASE}-1m` },
    { effort: "max", longContext: true, known: ONLY_1M, picked: `${BASE}-1m` },
    { effort: undefined, longContext: false, known: NONE, picked: BASE },
    { effort: "high", longContext: false, known: NONE, picked: BASE },
    { effort: "max", longContext: true, known: NONE, picked: BASE },
  ]

  test.each(rows)(
    "effort $effort, 1M context $longContext picks $picked",
    ({ effort, longContext, known, picked }) => {
      expect(pickCopilotVariantId(BASE, { effort, longContext }, known)).toBe(
        picked,
      )
    },
  )

  test.each(CLIENT_EFFORTS)(
    "effort %p leaves a variant id and a non-Claude id alone",
    (effort) => {
      const options = { effort, longContext: true }
      expect(pickCopilotVariantId(`${BASE}-high`, options, ALL)).toBe(
        `${BASE}-high`,
      )
      expect(
        pickCopilotVariantId("gpt-5.4", options, ["gpt-5.4", "gpt-5.4-high"]),
      ).toBe("gpt-5.4")
    },
  )
})
