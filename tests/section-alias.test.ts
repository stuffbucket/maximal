import { describe, expect, test } from "bun:test"

import { canonicalHash, canonicalSection } from "../shell/src/section-alias"

describe("renamed section ids", () => {
  test("#budget is the old name of #rules", () => {
    expect(canonicalSection("budget")).toBe("rules")
    expect(canonicalHash("#budget")).toBe("#rules")
    expect(canonicalHash("budget")).toBe("#rules")
  })

  test("#logs is folded into the one System section", () => {
    expect(canonicalSection("logs")).toBe("diagnostics")
    expect(canonicalHash("#logs")).toBe("#diagnostics")
  })

  test("a sub-page after the section survives the rename", () => {
    expect(canonicalHash("#budget/limits")).toBe("#rules/limits")
  })

  test("a notification's focus and open survive the rename", () => {
    expect(canonicalHash("#budget?focus=daily")).toBe("#rules?focus=daily")
    expect(canonicalHash("#connectors/figjam?open=request")).toBe(
      "#connectors/figjam?open=request",
    )
  })

  test("current ids and unknown ids pass through unchanged", () => {
    expect(canonicalSection("rules")).toBe("rules")
    expect(canonicalHash("#rules")).toBe("#rules")
    expect(canonicalHash("#connectors/workiq")).toBe("#connectors/workiq")
    expect(canonicalSection("constructor")).toBe("constructor")
    expect(canonicalSection("")).toBe("")
  })
})
