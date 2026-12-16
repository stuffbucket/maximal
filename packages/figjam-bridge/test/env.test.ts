// envVar: the MAXIMAL_ name wins, the old name is a fallback that warns once on stderr.
import { afterEach, describe, expect, spyOn, test } from "bun:test"

import { envVar } from "../src/env"

const warn = spyOn(console, "warn").mockImplementation(() => {})

afterEach(() => {
  warn.mockClear()
})

// Each test uses its own variable names: the once-per-process warning is shared.
describe("envVar", () => {
  test("reads the new name, without a warning", () => {
    expect(
      envVar("MAXIMAL_FIGJAM_A", "FIGJAM_A", { MAXIMAL_FIGJAM_A: "1" }),
    ).toBe("1")
    expect(warn).not.toHaveBeenCalled()
  })

  test("falls back to the old name and warns once, naming the replacement", () => {
    const env = { FIGJAM_B: "old" }
    expect(envVar("MAXIMAL_FIGJAM_B", "FIGJAM_B", env)).toBe("old")
    expect(envVar("MAXIMAL_FIGJAM_B", "FIGJAM_B", env)).toBe("old")
    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      "FIGJAM_B is deprecated; set MAXIMAL_FIGJAM_B instead.",
    )
  })

  test("treats a blank new name as unset", () => {
    expect(
      envVar("MAXIMAL_FIGJAM_C", "FIGJAM_C", {
        MAXIMAL_FIGJAM_C: " ",
        FIGJAM_C: "old",
      }),
    ).toBe("old")
  })

  test("uses the new name when both differ, and warns without printing either value", () => {
    expect(
      envVar("MAXIMAL_FIGJAM_D", "FIGJAM_D", {
        MAXIMAL_FIGJAM_D: "new-secret",
        FIGJAM_D: "old-secret",
      }),
    ).toBe("new-secret")
    expect(warn).toHaveBeenCalledTimes(1)
    const message = String(warn.mock.calls[0]?.[0])
    expect(message).toContain("MAXIMAL_FIGJAM_D")
    expect(message).not.toContain("secret")
  })

  test("is quiet when both are set to the same value", () => {
    expect(
      envVar("MAXIMAL_FIGJAM_E", "FIGJAM_E", {
        MAXIMAL_FIGJAM_E: "same",
        FIGJAM_E: "same",
      }),
    ).toBe("same")
    expect(warn).not.toHaveBeenCalled()
  })

  test("returns a blank value when neither is set, and undefined when both are absent", () => {
    expect(envVar("MAXIMAL_FIGJAM_F", "FIGJAM_F", { FIGJAM_F: "" })).toBe("")
    expect(envVar("MAXIMAL_FIGJAM_F", "FIGJAM_F", {})).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})
