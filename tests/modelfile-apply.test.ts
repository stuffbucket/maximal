import { afterEach, describe, expect, test } from "bun:test"

import type { Modelfile } from "~/lib/models/modelfiles"
import type { Model } from "~/services/copilot/get-models"

import {
  __resetRefusedSettingsForTests,
  modelfileAdjustments,
  type ModelfileWire,
  modelfileWarnings,
  type SamplingSetting,
  recordRefusedSettings,
  refusedSettings,
  switchedOffSampling,
  wireFor,
} from "~/lib/models/modelfile-apply"
import { setModels, state } from "~/lib/runtime-state/state"

function model(
  id: string,
  endpoints: Array<string>,
  supports: Record<string, unknown> = {},
): Model {
  return {
    capabilities: {
      family: id,
      limits: { max_output_tokens: 1000 },
      object: "model_capabilities",
      supports,
      tokenizer: "o200k_base",
      type: "chat",
    },
    id,
    model_picker_enabled: true,
    name: id,
    object: "model",
    preview: false,
    supported_endpoints: endpoints,
    vendor: "test",
    version: "1",
  }
}

const CLAUDE = model("claude-x", ["/v1/messages"])
const ADAPTIVE = model("claude-y", ["/v1/messages"], {
  adaptive_thinking: true,
})
const GPT = model("gpt-x", ["/responses", "/chat/completions"])

function file(options: Modelfile["options"], extra: Partial<Modelfile> = {}) {
  return { name: "m", from: "x", file: "m.Modelfile", options, ...extra }
}

const originalModels = state.models

afterEach(() => {
  __resetRefusedSettingsForTests()
  state.models = originalModels
})

const EVERY_SAMPLING = file({
  temperature: 1,
  top_p: 0.5,
  top_k: 5,
  seed: 1,
  stop: ["x"],
})

describe("switchedOffSampling", () => {
  test("is empty when the model and wire take every setting set", () => {
    expect(
      switchedOffSampling(
        file({ temperature: 1, top_k: 5 }),
        CLAUDE,
        "messages",
      ).size,
    ).toBe(0)
  })

  test("switches off what the wire has no field for", () => {
    expect([
      ...switchedOffSampling(
        file({ top_k: 5, stop: ["x"], seed: 1 }),
        GPT,
        "responses",
      ).keys(),
    ]).toEqual(["top_k", "seed", "stop"])
  })

  test("switches off sampling on an adaptive-thinking Claude model, not stop", () => {
    expect([
      ...switchedOffSampling(
        file({ temperature: 1, stop: ["x"] }),
        ADAPTIVE,
        "messages",
      ).keys(),
    ]).toEqual(["temperature"])
  })

  test("keeps temperature and switches off top_p when both are set on Claude", () => {
    expect([
      ...switchedOffSampling(
        file({ temperature: 1, top_p: 0.5 }),
        CLAUDE,
        "messages",
      ).keys(),
    ]).toEqual(["top_p"])
  })

  test("switches off what the model refused", () => {
    recordRefusedSettings("gpt-x", ["temperature"])
    expect(
      switchedOffSampling(file({ temperature: 1 }), GPT, "chat").get(
        "temperature",
      ),
    ).toBe("gpt-x refused it")
  })
})

describe("switchedOffSampling on each wire", () => {
  const offByWire: Array<[ModelfileWire, Array<SamplingSetting>]> = [
    ["messages", ["seed", "top_p"]],
    ["messages-via-responses", ["temperature", "top_k", "seed", "stop"]],
    ["messages-via-chat", ["top_k", "seed"]],
    ["responses", ["top_k", "seed", "stop"]],
    ["chat", ["top_k"]],
  ]

  test.each(offByWire)(
    "%s switches off %p when every sampling setting is set",
    (wire, off) => {
      expect([
        ...switchedOffSampling(EVERY_SAMPLING, CLAUDE, wire).keys(),
      ]).toEqual(off)
    },
  )

  test("applies the adaptive-thinking and temperature-or-top_p rules only on /v1/messages itself", () => {
    const both = file({ temperature: 1, top_p: 0.5 })
    expect(switchedOffSampling(both, ADAPTIVE, "messages-via-chat").size).toBe(
      0,
    )
    expect(switchedOffSampling(both, CLAUDE, "messages-via-chat").size).toBe(0)
  })

  test("a refused temperature leaves top_p on", () => {
    recordRefusedSettings("claude-x", ["temperature"])
    expect([
      ...switchedOffSampling(
        file({ temperature: 1, top_p: 0.5 }),
        CLAUDE,
        "messages",
      ).keys(),
    ]).toEqual(["temperature"])
  })
})

describe("wireFor", () => {
  const wireByEndpoints: Array<[Array<string>, ModelfileWire]> = [
    [["/v1/messages", "/responses"], "messages"],
    [["/responses", "/chat/completions"], "messages-via-responses"],
    [["/chat/completions"], "messages-via-chat"],
    [[], "messages-via-chat"],
  ]

  test.each(wireByEndpoints)(
    "a /v1/messages request for a model serving %p goes on %s",
    (endpoints, wire) => {
      expect(wireFor("messages", model("m", endpoints))).toBe(wire)
    },
  )

  test("the other routes keep their own wire", () => {
    expect(wireFor("responses", CLAUDE)).toBe("responses")
    expect(wireFor("chat", CLAUDE)).toBe("chat")
  })
})

describe("learned refusals", () => {
  test("add up per model and leave other models alone", () => {
    recordRefusedSettings("claude-x", ["temperature"])
    recordRefusedSettings("claude-x", ["top_p"])
    expect([...refusedSettings("claude-x")]).toEqual(["temperature", "top_p"])
    expect(refusedSettings("gpt-x").size).toBe(0)
  })

  test("are forgotten when Copilot's model list is replaced", () => {
    recordRefusedSettings("claude-x", ["temperature"])
    setModels({ object: "list", data: [] })
    expect(refusedSettings("claude-x").size).toBe(0)
  })
})

describe("modelfileAdjustments", () => {
  test("doesn't call num_predict at the output limit cut", () => {
    expect(
      modelfileAdjustments(file({ num_predict: 1000 }), CLAUDE, "messages"),
    ).toEqual([])
  })

  test("doesn't call num_predict at the Responses minimum raised", () => {
    const roomy = {
      ...CLAUDE,
      capabilities: {
        ...CLAUDE.capabilities,
        limits: { max_output_tokens: 64_000 },
      },
    }
    expect(
      modelfileAdjustments(
        file({ num_predict: 12_800 }),
        roomy,
        "messages-via-responses",
      ),
    ).toEqual([])
  })

  test("switches ADAPTER off", () => {
    expect(
      modelfileAdjustments(
        file(undefined, { adapter: "./lora.gguf" }),
        CLAUDE,
        "messages",
      ),
    ).toEqual(["ADAPTER is off (Copilot models don't take it)"])
  })
})

describe("modelfileWarnings", () => {
  test("names settings no Copilot model takes, per route, and a clamped num_predict", () => {
    expect(
      modelfileWarnings(
        file(
          { min_p: 0.1, top_k: 5, num_predict: 4000 },
          { template: "{{ .Prompt }}", requires: "0.40.0" },
        ),
        GPT,
      ),
    ).toEqual([
      "TEMPLATE is off (Copilot models don't take it) on /v1/messages, /responses, /chat/completions",
      "min_p is off (Copilot models don't take it) on /v1/messages, /responses, /chat/completions",
      "top_k is off (this route has no such field for the model) on /v1/messages, /responses, /chat/completions",
      "num_predict 4000 is cut to gpt-x's 1000-token output limit on /v1/messages, /responses, /chat/completions",
      "num_predict 1000 is raised to 12800 (the least sent through the Responses API) on /v1/messages",
      "REQUIRES is ignored for a Copilot model",
    ])
  })

  test("is empty for a Modelfile everything applies to", () => {
    expect(modelfileWarnings(file({ temperature: 1 }), CLAUDE)).toEqual([])
  })
})
