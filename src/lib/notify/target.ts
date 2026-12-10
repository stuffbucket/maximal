/**
 * Notice targets as location hashes. A target (`NoticeTarget` in
 * ~/lib/config/settings-types) opens the main window at
 * `#<path>[?focus=<item>&open=<detail|request>]`: the path is the hash the
 * window already routes on (`#connectors/figjam`, `#rules`), and the query
 * names the item to scroll to and highlight and what to open. Each path
 * segment and the focus are escaped like `encodeURIComponent`; the shell
 * builds the same hash (`notifications::NoticeTarget::hash` in
 * shell/src-tauri/src/notifications.rs) and the Settings page reads it back
 * (shell/src/deep-link.ts).
 *
 * Pure and import-free at runtime, so the Settings bundle can use it too.
 */

import type {
  NoticeOpen,
  NoticeSurface,
  NoticeTarget,
} from "../config/settings-types"

/** The hash, without its `#`, that opens `target`. */
export function targetHash(target: NoticeTarget): string {
  const path = target.path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")
  const query: Array<string> = []
  if (target.focus !== undefined) {
    query.push(`focus=${encodeURIComponent(target.focus)}`)
  }
  if (target.open !== undefined) query.push(`open=${target.open}`)
  return query.length === 0 ? path : `${path}?${query.join("&")}`
}

/** A location hash read back: the path's segments (decoded), the focus and
 *  what to open. Unknown query keys are ignored. */
export interface ParsedTargetHash {
  segments: Array<string>
  focus: string | null
  open: NoticeOpen | null
}

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

export function parseTargetHash(hash: string): ParsedTargetHash {
  const raw = hash.replace(/^#/, "")
  const queryAt = raw.indexOf("?")
  const pathPart = queryAt === -1 ? raw : raw.slice(0, queryAt)
  const queryPart = queryAt === -1 ? "" : raw.slice(queryAt + 1)
  const segments =
    pathPart === "" ?
      []
    : pathPart.split("/").map((segment) => decode(segment) ?? "")
  let focus: string | null = null
  let open: NoticeOpen | null = null
  for (const pair of queryPart.split("&")) {
    const eq = pair.indexOf("=")
    if (eq === -1) continue
    const key = pair.slice(0, eq)
    const value = decode(pair.slice(eq + 1))
    if (value === null || value === "") continue
    if (key === "focus") focus = value
    if (key === "open" && (value === "detail" || value === "request"))
      open = value
  }
  return { segments, focus, open }
}

/** Convenience builders for the targets most notices use. */
export const noticeTargets = {
  /** A Settings section, optionally an item on it
   *  (`settings("appearance", "notifications")`). */
  settings(section: string, focus?: string): NoticeTarget {
    return {
      surface: "settings",
      path: section,
      ...(focus === undefined ? {} : { focus }),
    }
  },
  /** A connector's page; `open: "request"` opens the request it is waiting
   *  on (a FigJam panel asking to pair). */
  connector(id: string, open?: NoticeOpen): NoticeTarget {
    return {
      surface: "settings",
      path: `connectors/${id}`,
      ...(open === undefined ? {} : { open }),
    }
  },
  /** A Modelfile in Models, its detail dialog open. */
  modelfile(name: string): NoticeTarget {
    return { surface: "settings", path: "models", focus: name, open: "detail" }
  },
  /** An API key in Integrations → API clients. */
  apiKey(id: string): NoticeTarget {
    return { surface: "settings", path: "api-clients", focus: id }
  },
  /** A rule in the Rules window. */
  rule(id: string): NoticeTarget {
    return { surface: "rules", path: "rules", focus: id }
  },
  /** A whole surface (`dashboard`, `sessions`, `rules`). */
  surface(surface: Exclude<NoticeSurface, "settings">): NoticeTarget {
    return { surface, path: surface }
  },
} as const
