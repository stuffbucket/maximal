import { state } from "~/lib/runtime-state/state"

import { resolveModelMapping } from "./model-mapping"
import { lookUpContextWindows } from "./modelfile-context"
import { modelfiles } from "./modelfiles"

/** The ids whose context window `requestedModel`'s Modelfile needs and no
 *  source states yet; empty when it isn't such a Modelfile. */
function unknownContextIds(requestedModel: string): ReadonlyArray<string> {
  const result = resolveModelMapping({
    requestedModel,
    rules: [],
    models: state.models?.data ?? [],
    endpoint: null,
    modelfiles: modelfiles(),
  })
  return (
      result.status === "invalid-target" && result.reason === "context-unknown"
    ) ?
      (result.context?.unknownIds ?? [])
    : []
}

/**
 * Before a request for `requestedModel` is resolved: when it names a
 * Modelfile whose `num_ctx` can't be checked because the catalog leaves a
 * context window blank, ask the providers. Resolution then serves it or
 * answers 400 with the reason.
 */
export async function prepareModelfileContext(
  requestedModel: string,
): Promise<void> {
  await lookUpContextWindows(() => unknownContextIds(requestedModel))
}

/** `prepareModelfileContext` for every Modelfile, before a model list. */
export async function prepareModelfileContexts(): Promise<void> {
  for (const name of modelfiles().keys()) {
    await prepareModelfileContext(name)
  }
}
