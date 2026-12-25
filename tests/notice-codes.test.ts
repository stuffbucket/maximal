/**
 * The contract between the sidecar's notice codes (src/lib/notify/codes.ts),
 * the shell's wording (`native-notice-<code>-*` in the catalogs, read by
 * `notifications::notice_wording`) and the Settings page's route table
 * (shell/src/deep-link.ts). A code the sidecar can send must be worded in
 * every full locale and lead somewhere the page can open; a plugin's notice
 * code must be registered.
 */

import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"

import { NoticeTarget } from "~/lib/config/settings-types"
import {
  NOTICE_CODES,
  type NoticeCodeSpec,
  deriveTarget,
} from "~/lib/notify/codes"

import {
  DEEP_LINK_ROUTES,
  SECTIONS,
  resolveDeepLink,
} from "../shell/src/deep-link"

const REPO = resolve(import.meta.dir, "..")
const I18N = join(REPO, "shell/src/i18n")

/** The full catalogs (docs/dev/i18n.md); the regional ones fall back to them. */
const FULL_LOCALES = ["en", "es", "zh", "fr", "de", "ru", "ja", "it", "pt"]

function catalog(locale: string): Record<string, string> {
  return JSON.parse(
    readFileSync(join(I18N, `${locale}.json`), "utf8"),
  ) as Record<string, string>
}

function placeholders(text: string): Array<string> {
  return [...text.matchAll(/\{([\w-]+)\}/g)].map((match) => match[1])
}

const codes = Object.entries(NOTICE_CODES) as Array<[string, NoticeCodeSpec]>

describe("every notice code is worded in every locale", () => {
  for (const locale of FULL_LOCALES) {
    test(locale, () => {
      const strings = catalog(locale)
      for (const [code, spec] of codes) {
        const required = spec.params.filter((p) => !p.endsWith("?"))
        const all = spec.params.map((p) => p.replace(/\?$/, ""))
        // `{name}` is the source's name when the notice has no `name` param.
        const always = new Set([...required, "name"])
        const anyParam = new Set([...all, "name"])
        const title = strings[`native-notice-${code}-title`]
        const body = strings[`native-notice-${code}-body`]
        expect(title, `${locale}: native-notice-${code}-title`).toBeString()
        expect(body, `${locale}: native-notice-${code}-body`).toBeString()
        for (const name of placeholders(title)) {
          expect(
            always.has(name),
            `${locale} ${code} title uses {${name}}`,
          ).toBe(true)
        }
        for (const name of placeholders(body)) {
          expect(
            anyParam.has(name),
            `${locale} ${code} body uses {${name}}`,
          ).toBe(true)
        }
        // A body that uses an optional param needs a short one without it.
        if (placeholders(body).some((name) => !always.has(name))) {
          const short = strings[`native-notice-${code}-body-short`]
          expect(
            short,
            `${locale}: native-notice-${code}-body-short`,
          ).toBeString()
          for (const name of placeholders(short)) {
            expect(
              always.has(name),
              `${locale} ${code} short body uses {${name}}`,
            ).toBe(true)
          }
        }
      }
    })
  }

  test("no locale words a code the sidecar doesn't send", () => {
    for (const locale of FULL_LOCALES) {
      const worded = Object.keys(catalog(locale))
        .filter((key) => key.startsWith("native-notice-"))
        .map((key) =>
          key
            .replace(/^native-notice-/, "")
            .replace(/-(?:title|body|body-short)$/, ""),
        )
      for (const code of worded)
        expect(Object.keys(NOTICE_CODES)).toContain(code)
    }
  })
})

describe("every notice code leads somewhere the page resolves", () => {
  for (const [code, spec] of codes) {
    test(code, () => {
      const params = Object.fromEntries(
        spec.params.map((name) => [name.replace(/\?$/, ""), "sample-id"]),
      )
      const target = deriveTarget(spec, params)
      expect(target, `${code} derives a target`).not.toBeNull()
      expect(
        NoticeTarget.safeParse(target).success,
        `${code}'s target parses`,
      ).toBe(true)
      const route = target && resolveDeepLink(target)
      expect(route, `${code} → ${spec.route}`).not.toBeNull()
    })
  }

  test("every route's section is one the window routes on", () => {
    for (const route of DEEP_LINK_ROUTES) {
      expect(SECTIONS as ReadonlyArray<string>).toContain(
        route.path.split("/")[0],
      )
    }
  })

  test("the page refuses what it can't open", () => {
    expect(resolveDeepLink({ surface: "settings", path: "nowhere" })).toBeNull()
    expect(
      resolveDeepLink({ surface: "settings", path: "connectors", focus: "x" }),
    ).toBeNull()
    expect(
      resolveDeepLink({
        surface: "settings",
        path: "connectors/x",
        open: "detail",
      }),
    ).not.toBeNull()
    expect(
      resolveDeepLink({
        surface: "settings",
        path: "api-clients",
        open: "request",
      }),
    ).toBeNull()
    expect(
      resolveDeepLink({ surface: "dashboard", path: "rules", focus: "x" }),
    ).toBeNull()
  })

  test("the shell's own notifications lead to routes the page has", () => {
    // notifications::target_for_kind in shell/src-tauri/src/notifications.rs.
    const rust = readFileSync(
      join(REPO, "shell/src-tauri/src/notifications.rs"),
      "utf8",
    )
    const body = rust.slice(rust.indexOf("pub(super) fn target_for_kind"))
    const targets = [
      ...body
        .slice(0, body.indexOf("\n}\n"))
        .matchAll(
          /NoticeTarget::settings\("([^"]+)"\)(?:\.focused\("([^"]+)"\))?/g,
        ),
    ].map(([, path, focus]) => ({
      surface: "settings" as const,
      path,
      ...(focus ? { focus } : {}),
    }))
    expect(targets.length).toBeGreaterThan(0)
    for (const target of targets) {
      expect(resolveDeepLink(target), JSON.stringify(target)).not.toBeNull()
    }
  })
})

describe("every notice code a plugin sends is registered", () => {
  test("literal and constant codes in packages/*/src", () => {
    const sent = new Set<string>()
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name !== "node_modules" && entry.name !== "tests")
            walk(path)
          continue
        }
        if (!entry.name.endsWith(".ts")) continue
        const text = readFileSync(path, "utf8")
        for (const match of text.matchAll(
          /notify\??\.?\(\{\s*code:\s*"([^"]+)"/g,
        ))
          sent.add(match[1])
        for (const match of text.matchAll(
          /export const (?:\w+_NOTICE|SIGN_IN_NOT_SAVED) = "([^"]+)"/g,
        )) {
          sent.add(match[1])
        }
      }
    }
    for (const pkg of readdirSync(join(REPO, "packages"))) {
      try {
        walk(join(REPO, "packages", pkg, "src"))
      } catch {
        // A package without src/.
      }
    }
    expect([...sent].sort()).toEqual(
      [
        "connected",
        "connector-error",
        "connector-sign-in-needed",
        "figjam-agent-joined",
        "figjam-agent-unidentified",
        "figjam-bridge-failed",
        "figjam-pair-expired",
        "figjam-panel-joined",
        "figjam-pair-requested",
        "images-approval-requested",
        "sign-in-not-saved",
      ].sort(),
    )
    for (const code of sent) expect(Object.keys(NOTICE_CODES)).toContain(code)
  })
})
