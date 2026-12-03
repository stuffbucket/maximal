import { Hono } from "hono"

import {
  codexAliasEntries,
  codexModelCatalog,
  wantsCodexCatalog,
} from "~/apps/codex/models-catalog"
import { forwardError } from "~/lib/errors/error"
import { isVariantId } from "~/lib/models/anthropic-id-rewrite"
import { aliasModels } from "~/lib/models/modelfile-listing"
import { prepareModelfileContexts } from "~/lib/models/modelfile-prepare"
import { modelfiles } from "~/lib/models/modelfiles"
import { cacheModels } from "~/lib/platform/utils"
import { getPluginGateway } from "~/lib/plugins/gateway"
import { state } from "~/lib/runtime-state/state"

import { withoutUnservedModels } from "./served-models"
import {
  anthropicModelList,
  openAiModelList,
  prefersAnthropicModels,
} from "./wire-models"

export const modelRoutes = new Hono()

modelRoutes.get("/", async (c) => {
  try {
    if (!state.models) {
      // This should be handled by startup logic, but as a fallback.
      await cacheModels()
    }

    // A Modelfile's num_ctx may need a window the catalog leaves blank; find
    // it (which can refresh the catalog) before reading the catalog below.
    await prepareModelfileContexts()

    // Drop Copilot variant ids (`-high`, `-xhigh`, `-1m`, `-1m-internal`).
    // Anthropic exposes those as request-time parameters, not separate
    // ids; keeping them in the listing makes Claude Desktop's picker
    // show duplicate "Opus 4.7" entries. The handlers route the right
    // upstream variant when output_config.effort or the 1M-context beta
    // header is set.
    // Operation models (decisions) are listed only while a plugin serves them.
    const visible = withoutUnservedModels(
      (state.models?.data ?? []).filter((model) => !isVariantId(model.id)),
      getPluginGateway()?.operations().servedModels(),
    )
    // Modelfile aliases join after the variant filter, so one named like a
    // variant id is judged by the full catalog, as the routes judge it. An
    // ALIAS that is a real model id replaces that model's row. Codex builds
    // its alias entries from the full visible list's catalog.
    const files = modelfiles()
    const aliases = aliasModels(state.models?.data ?? [], files)
    const aliasIds = new Set(aliases.map((alias) => alias.id))
    const base = visible.filter((model) => !aliasIds.has(model.id))
    const models = [...base, ...aliases]

    // Serve the shape the client's protocol expects. Anthropic clients
    // (Claude Desktop, the anthropic SDK) are detected via the
    // `anthropic-version` header / user-agent; everything else gets the
    // historical OpenAI default. Both shapes are built by explicit mappers
    // (`wire-models.ts`) so no raw Copilot field (billing, policy, …) leaks.
    // Codex adds `?client_version=` and reads its own catalog from `models`.
    // The OpenAI list stays alongside, so a misdetected caller loses nothing.
    if (wantsCodexCatalog(c.req.url)) {
      // Only the aliases the other lists show: a Modelfile named like a real
      // model that Codex can't drive is still shadowed by that model.
      const listed = new Map(
        [...files].filter(([name]) =>
          aliases.some((alias) => alias.id === name),
        ),
      )
      const catalog = codexModelCatalog(visible)
      const aliasEntries = codexAliasEntries(catalog, listed)
      const replaced = new Set(aliasEntries.map((entry) => entry.slug))
      return c.json({
        ...openAiModelList(models),
        models: [
          ...catalog.filter((entry) => !replaced.has(entry.slug)),
          ...aliasEntries,
        ],
      })
    }

    return c.json(
      prefersAnthropicModels(c.req.raw.headers) ?
        anthropicModelList(models)
      : openAiModelList(models),
    )
  } catch (error) {
    return await forwardError(c, error)
  }
})
