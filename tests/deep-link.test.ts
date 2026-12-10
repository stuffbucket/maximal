/**
 * The Settings page's reading of a notification's target
 * (shell/src/deep-link.ts): which section a hash shows and what it asks the
 * page to focus or open.
 */

import { describe, expect, test } from "bun:test"

import {
  isSectionId,
  readDeepLink,
  resolveDeepLink,
} from "../shell/src/deep-link"

describe("reading a deep link", () => {
  test("a plain section", () => {
    expect(readDeepLink("#appearance")).toEqual({
      section: "appearance",
      rest: [],
      focus: null,
      open: null,
    })
  })

  test("a sub-page, an item and what to open", () => {
    expect(readDeepLink("#connectors/figjam?open=request")).toEqual({
      section: "connectors",
      rest: ["figjam"],
      focus: null,
      open: "request",
    })
    expect(readDeepLink("#models?focus=my-model%3Av1&open=detail")).toEqual({
      section: "models",
      rest: [],
      focus: "my-model:v1",
      open: "detail",
    })
  })

  test("a renamed section is read under its current id", () => {
    expect(readDeepLink("#budget?focus=daily")).toMatchObject({
      section: "rules",
      focus: "daily",
    })
    expect(isSectionId(readDeepLink("#budget?focus=daily").section)).toBe(true)
  })

  test("an empty hash asks for nothing", () => {
    expect(readDeepLink("")).toEqual({
      section: "",
      rest: [],
      focus: null,
      open: null,
    })
  })
})

describe("resolving a target", () => {
  test("each kind of item the page can bring into view", () => {
    expect(
      resolveDeepLink({ surface: "rules", path: "rules", focus: "daily" })
        ?.focus,
    ).toBe("rule")
    expect(
      resolveDeepLink({
        surface: "settings",
        path: "models",
        focus: "m",
        open: "detail",
      })?.focus,
    ).toBe("modelfile")
    expect(
      resolveDeepLink({ surface: "settings", path: "api-clients", focus: "k1" })
        ?.focus,
    ).toBe("api-key")
    expect(
      resolveDeepLink({
        surface: "settings",
        path: "appearance",
        focus: "notifications",
      })?.focus,
    ).toBe("card")
    expect(
      resolveDeepLink({
        surface: "settings",
        path: "connectors/figjam",
        open: "request",
      }),
    ).not.toBeNull()
  })
})
