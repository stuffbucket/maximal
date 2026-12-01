import { describe, expect, test } from "bun:test"
import path from "node:path"

import { resolvePiAgentDirectory } from "~/apps/pi/paths"

describe("Pi agent directory resolution", () => {
  const homeDirectory = path.resolve("/home/tester")

  test("treats an empty environment override as unset", () => {
    expect(resolvePiAgentDirectory({ environment: "", homeDirectory })).toBe(
      path.join(homeDirectory, ".pi", "agent"),
    )
  })

  test("expands Pi's tilde environment directory", () => {
    expect(
      resolvePiAgentDirectory({
        environment: "~/.pi/custom-agent",
        homeDirectory,
      }),
    ).toBe(path.join(homeDirectory, ".pi", "custom-agent"))
  })

  test("rejects a relative persisted directory instead of targeting another file", () => {
    expect(() =>
      resolvePiAgentDirectory({
        persisted: "relative-agent",
        homeDirectory,
      }),
    ).toThrow("must be an absolute path")
  })
})
