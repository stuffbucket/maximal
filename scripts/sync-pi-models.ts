import os from "node:os"
import path from "node:path"
import { parseArgs } from "node:util"

import { fetchPiCatalog } from "~/apps/pi/catalog"
import { projectPiCost } from "~/apps/pi/models"
import { syncPiModels } from "~/apps/pi/sync"
import { resolveBudgetDisplay } from "~/lib/budget/units"
import { getConfig } from "~/lib/config/config"
import { atomicWriteJson } from "~/lib/platform/atomic-json"

const { values } = parseArgs({
  options: {
    write: { type: "boolean", default: false },
    "include-inactive": { type: "boolean", default: false },
    file: { type: "string" },
    "account-type": { type: "string", default: "individual" },
  },
})
const filePath = values.file ?? path.join(process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent"), "models.json")
const catalog = await fetchPiCatalog(values["account-type"])
const creditUsd = resolveBudgetDisplay(getConfig().budget).creditUsd
const result = await syncPiModels({
  filePath,
  catalog: catalog.data,
  write: values.write,
  creditUsd,
})
console.log(`${result.models.length} chat models, ${result.models.filter(model => model.cost).length} with Copilot prices`)
console.log(`Added: ${result.added.join(", ") || "none"}`)
console.log(`Removed: ${result.removed.join(", ") || "none"}`)
if (result.written) {
  console.log(`Updated ${filePath}`)
  console.log(`Backup: ${result.backup}`)
}
if (values["include-inactive"]) {
  const inactive = catalog.data
    .filter((model) => model.capabilities.type && model.capabilities.type !== "chat")
    .map((model) => {
      const { id, name, capabilities: { type, limits } } = model
      return {
        id, name, type,
        contextWindow: limits.max_context_window_tokens ?? limits.max_prompt_tokens,
        maxTokens: limits.max_output_tokens,
        maxInputs: limits.max_inputs,
        cost: projectPiCost(model, creditUsd),
      }
    })
  console.log(`${inactive.length} non-chat models (display only)`)
  if (values.write) {
    const displayPath = path.join(path.dirname(filePath), "maximal-inactive-models.json")
    atomicWriteJson(displayPath, inactive, { label: "Pi non-chat model list" })
    console.log(`Saved ${displayPath}`)
  }
}
if (!values.write && (result.changed || values["include-inactive"])) {
  console.log("Preview only. Pass --write to apply.")
} else if (!result.changed) {
  console.log("Chat models already current.")
}
