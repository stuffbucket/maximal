import type { Model } from "~/services/copilot/get-models"

import type { Modelfile } from "./modelfiles"

/**
 * The catalog rows a Modelfile alias adds to a model list: a copy of its
 * `FROM` model under the alias name. A Modelfile whose `FROM` isn't listed is
 * skipped, and so is one named like a listed model — the real model wins,
 * matching how the routes resolve the name.
 */
export function aliasModels(
  models: ReadonlyArray<Model>,
  files: ReadonlyMap<string, Modelfile>,
): Array<Model> {
  const byId = new Map(models.map((model) => [model.id, model]))
  const aliases: Array<Model> = []
  for (const { name, from } of files.values()) {
    const base = byId.get(from)
    if (base && !byId.has(name)) aliases.push({ ...base, id: name, name })
  }
  return aliases
}
