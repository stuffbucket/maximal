import { state } from "~/lib/runtime-state/state"

import { reverseId } from "./anthropic-id-rewrite"
import { contextLookupIds, lookUpContextWindows } from "./modelfile-context"
import { currentModelfileStatuses } from "./modelfile-status"
import { modelfiles } from "./modelfiles"

/** The ids whose context window `requestedModel`'s Modelfile needs and no
 *  source states yet; empty when it isn't a Modelfile with `num_ctx`. */
function unknownContextIds(requestedModel: string): ReadonlyArray<string> {
  const modelfile = modelfiles().get(requestedModel)
  const wanted = modelfile?.contextWindow
  if (!modelfile || wanted === undefined) return []
  const models = state.models?.data ?? []
  // A file named like a real model is never used, by its name or its
  // aliases (they answer 400), so it needs no lookup.
  const fileName = reverseId(modelfile.name)
  if (models.some((model) => model.id === fileName)) return []
  const target = reverseId(modelfile.from)
  const from = models.find((model) => model.id === target)
  return from ? contextLookupIds(from, wanted, models) : []
}

/**
 * Before a request for `requestedModel` is resolved: when it names a
 * Modelfile whose `num_ctx` needs a context window the catalog leaves blank,
 * ask the providers. Resolution then serves it or answers 400 with the
 * reason.
 */
export async function prepareModelfileContext(
  requestedModel: string,
): Promise<void> {
  await lookUpContextWindows(() => unknownContextIds(requestedModel))
  // Logs any Modelfile whose status changed since the last look.
  currentModelfileStatuses()
}

/** `prepareModelfileContext` for every Modelfile, before a model list. */
export async function prepareModelfileContexts(): Promise<void> {
  await Promise.all(
    [...modelfiles().keys()].map((name) => prepareModelfileContext(name)),
  )
}
