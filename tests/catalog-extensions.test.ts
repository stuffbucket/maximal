import { expect, test } from "bun:test"

import { toAnthropicModel, toOpenAiModel } from "~/routes/models/wire-models"
import { normalizeModelsResponse } from "~/services/copilot/get-models"

test("catalog extensions survive normalization without changing public models", () => {
  const sparse = {
    id: "example",
    model_picker_enabled: false,
    name: "Example",
    object: "model",
    preview: false,
    vendor: "test",
    version: "1",
  }
  const extended = {
    ...sparse,
    future_root: 1,
    capabilities: {
      future_sibling: { modes: ["example"] },
      supports: { future_flag: true },
      limits: { future_limit: 3 },
    },
  }
  const [model, baseline] = normalizeModelsResponse({
    data: [extended, sparse],
  }).data

  expect(model).toMatchObject(extended)
  expect(baseline.capabilities).toMatchObject({ supports: {}, limits: {} })
  for (const project of [toOpenAiModel, toAnthropicModel]) {
    expect(project({ model })).toEqual(project({ model: baseline }))
  }
})
