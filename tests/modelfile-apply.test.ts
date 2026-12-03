import { afterEach, describe, expect, test } from "bun:test"

import type { Modelfile } from "~/lib/models/modelfiles"
import type { Model } from "~/services/copilot/get-models"

import {
  __resetRefusedSettingsForTests,
  modelfileWarnings,
  recordRefusedSettings,
  switchedOffSampling,
} from "~/lib/models/modelfile-apply"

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

afterEach(() => {
  __resetRefusedSettingsForTests()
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
