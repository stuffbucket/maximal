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

import type { NoticeOpen, NoticeTarget } from "../config/settings-types"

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
