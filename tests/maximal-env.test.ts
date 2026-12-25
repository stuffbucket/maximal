import { describe, expect, test } from "bun:test"

import { readMaximalEnv } from "~/lib/platform/maximal-env"

describe("readMaximalEnv", () => {
  test("returns the trimmed value", () => {
    expect(
      readMaximalEnv("MAXIMAL_GITHUB_OAUTH_APP", {
        MAXIMAL_GITHUB_OAUTH_APP: " opencode ",
      }),
    ).toBe("opencode")
  })

  test("unset, empty and blank all count as unset", () => {
    for (const value of [undefined, "", "  "]) {
      expect(
        readMaximalEnv("MAXIMAL_CONFIG_DIR", { MAXIMAL_CONFIG_DIR: value }),
      ).toBeUndefined()
    }
  })
})
