import type { Model } from "~/services/copilot/get-models"

import type { Modelfile } from "./modelfiles"

import { resolveModelMapping } from "./model-mapping"

/**
 * The catalog rows Modelfile aliases add to a model list: a copy of the
 * resolved `FROM` model under the alias name. `models` is the full catalog.
 * A Modelfile is listed when its name resolves with no endpoint to check, so
 * the list and the routes agree on a name that shadows a real model (variant
 * ids included), a missing `FROM`, and a `FROM` that isn't a chat model; the
 * last two are warned about once. A route whose endpoint `FROM` lacks still
 * answers 400.
 */
export function aliasModels(
  models: ReadonlyArray<Model>,
  files: ReadonlyMap<string, Modelfile>,
): Array<Model> {
  const aliases: Array<Model> = []
  for (const name of files.keys()) {
    const result = resolveModelMapping({
      requestedModel: name,
      rules: [],
      models,
      endpoint: null,
      modelfiles: files,
    })
    if (result.status === "resolved" && result.modelfile) {
      aliases.push({ ...result.model, id: name, name })
    }
  }
  return aliases
}
