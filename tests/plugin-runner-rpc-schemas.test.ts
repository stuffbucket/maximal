import type { ProviderQuotaWindow } from "@stuffbucket/maximal-plugin-sdk"

import { describe, expect, test } from "bun:test"

import {
  parseQuotaWindows,
  parseSettingsCommit,
  parseSettingsCommits,
  parseSettingsRevision,
} from "~/lib/plugins/runner/rpc-schemas"

const commit = { pluginId: "alpha", revision: 2, epoch: 5, text: "{}" }
const window: ProviderQuotaWindow = {
  provider: "alpha",
  id: "monthly",
  label: "Monthly",
  unit: "credits",
  observedAt: "2026-12-25T00:00:00.000Z",
  source: "endpoint",
}

describe("settings replies", () => {
  test("a snapshot parses, with the text optional", () => {
    expect(
      parseSettingsRevision({ pluginId: "alpha", revision: 0, epoch: 1 }),
    ).toEqual({ pluginId: "alpha", revision: 0, epoch: 1 })
    expect(parseSettingsRevision({ ...commit })).toEqual(commit)
  })

  test("the result is a copy the host's value cannot reach", () => {
    const reply = { ...commit }
    const parsed = parseSettingsCommit(reply)

    reply.text = "changed"

    expect(parsed).not.toBe(reply)
    expect(parsed.text).toBe("{}")
  })

  test("unknown fields are dropped", () => {
    expect(parseSettingsCommit({ ...commit, extra: true })).toEqual(commit)
  })

  test.each([
    ["a missing field", { pluginId: "alpha", revision: 1, epoch: 1 }],
    ["a fractional revision", { ...commit, revision: 1.5 }],
    ["a non-object", "nope"],
    ["null", null],
  ])(
    "a commit with %s is rejected with a readable message",
    (_label, value) => {
      expect(() => parseSettingsCommit(value)).toThrow(
        "Settings commit is invalid",
      )
    },
  )

  test("a snapshot with a non-string text is rejected", () => {
    expect(() =>
      parseSettingsRevision({ pluginId: "a", revision: 1, epoch: 1, text: 3 }),
    ).toThrow("Settings snapshot is invalid")
  })

  test("transaction commits must be an array of commits", () => {
    expect(parseSettingsCommits([commit, commit])).toEqual([commit, commit])
    expect(() => parseSettingsCommits({ 0: commit })).toThrow(
      "Transaction commits is invalid",
    )
    expect(() => parseSettingsCommits([{ ...commit, epoch: "1" }])).toThrow(
      "Transaction commits is invalid",
    )
  })
})

describe("provider quota windows", () => {
  test("a window parses with its optional fields", () => {
    const full: ProviderQuotaWindow = {
      ...window,
      used: 3,
      limit: 10,
      kind: "rolling",
      scope: { models: ["a"] },
      overage: { permitted: false },
    }

    expect(parseQuotaWindows([full])).toEqual([full])
  })

  test("a window missing observedAt or source is rejected", () => {
    const { observedAt: _observedAt, ...withoutObservedAt } = window
    const { source: _source, ...withoutSource } = window

    for (const bad of [withoutObservedAt, withoutSource]) {
      expect(() => parseQuotaWindows([bad])).toThrow(
        "Provider quota windows is invalid",
      )
    }
  })

  test("a bad kind or a non-array reply is rejected", () => {
    expect(() => parseQuotaWindows([{ ...window, kind: "daily" }])).toThrow(
      "Provider quota windows is invalid",
    )
    expect(() => parseQuotaWindows(window)).toThrow(
      "Provider quota windows is invalid",
    )
  })
})
