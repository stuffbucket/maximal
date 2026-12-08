import type { Model } from "~/services/copilot/get-models"

import type { Modelfile } from "./modelfiles"

import { isVariantId } from "./anthropic-id-rewrite"
import { resolveModelMapping } from "./model-mapping"

/** `model` with `num_ctx` as its window, when the Modelfile sets one. The
 *  prompt limit never exceeds the window. */
function withContextWindow(model: Model, window: number | undefined): Model {
  if (window === undefined) return model
  const { limits } = model.capabilities
  const prompt = limits.max_prompt_tokens
  return {
    ...model,
    capabilities: {
      ...model.capabilities,
      limits: {
        ...limits,
        max_context_window_tokens: window,
        ...(prompt === undefined ?
          {}
        : { max_prompt_tokens: Math.min(prompt, window) }),
      },
    },
  }
}

/** A catalog row a Modelfile serves: the model to list, and the file. */
export interface ModelfileRow {
  model: Model
  modelfile: Modelfile
}

/**
 * The catalog rows Modelfile aliases add to a model list: a copy of the
 * resolved `FROM` model under the alias name. `models` is the full catalog.
 * A Modelfile is listed when its name resolves with no endpoint to check, so
 * the list and the routes agree on a name that shadows a real model (variant
 * ids included), a missing `FROM`, and a `FROM` that isn't a chat model
 * (statuses report those). A route whose endpoint `FROM` lacks still
 * answers 400. The row is the model that serves the alias (a long-context
 * variant when `num_ctx` needs one), with `num_ctx` as its window. An
 * `ALIAS` that is a real model id gives a row that replaces that model's,
 * keeping its display name; one that is a hidden variant id gives none. Each
 * row carries its Modelfile, so a list can mark it.
 */
export function aliasModels(
  models: ReadonlyArray<Model>,
  files: ReadonlyMap<string, Modelfile>,
): Array<ModelfileRow> {
  const rows: Array<ModelfileRow> = []
  for (const name of files.keys()) {
    const result = resolveModelMapping({
      requestedModel: name,
      rules: [],
      models,
      endpoint: null,
      modelfiles: files,
    })
    if (result.status !== "resolved" || !result.modelfile) continue
    const real = models.find((model) => model.id === name)
    if (real && isVariantId(name)) continue
    rows.push({
      model: {
        ...withContextWindow(result.model, result.modelfile.contextWindow),
        id: name,
        name: real?.name ?? name,
      },
      modelfile: result.modelfile,
    })
  }
  return rows
}
