import { describe, expect, test } from "bun:test"

import { PluginContractError } from "../src/index"
import { validatePluginModule } from "../src/runtime/index"

/** The smallest module that passes the shape gate under `id`. */
function moduleNamed(id: string) {
  return {
    name: id,
    manifest: {
      id,
      kind: "extension",
      displayName: "Test",
      description: "A test plugin.",
      settingsVersion: 1,
    },
    inject: [],
    Config: {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: (value: unknown) => ({ value }),
      },
    },
    apply: () => undefined,
  }
}

describe("validate", () => {
  test("accepts an ordinary plugin id", () => {
    expect(validatePluginModule(moduleNamed("maximal-tools")).name).toBe(
      "maximal-tools",
    )
  })

  test("rejects the reserved plugin id", () => {
    // `maximal` is Maximal's own MCP endpoint (/mcp/maximal) and server name.
    let refused: unknown
    try {
      validatePluginModule(moduleNamed("maximal"))
    } catch (error) {
      refused = error
    }
    expect(refused).toBeInstanceOf(PluginContractError)
    expect((refused as PluginContractError).code).toBe("invalid-module")
    expect((refused as PluginContractError).message).toContain("reserved")
  })
})
