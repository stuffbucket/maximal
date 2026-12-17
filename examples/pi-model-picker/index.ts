import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import {
  type ExtensionAPI,
  type ExtensionContext,
  ModelSelectorComponent,
} from "@earendil-works/pi-coding-agent"
import { getKeybindings, mixColors, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui"

import { type InactiveModel, installPickerRenderer } from "./renderer.ts"

type Theme = ExtensionContext["ui"]["theme"]

/** Selection background tinted toward the accent: many themes (and translucent
 * terminals) make a plain selectedBg nearly invisible on the base background. */
function highlight(theme: Theme, text: string): string {
  try {
    const bg = mixColors(theme.colors.selectedBg, theme.colors.accent, 0.3)
    return theme.style(text, { bg })
  } catch {
    return theme.bg("selectedBg", text)
  }
}

const safeText = (value: unknown): value is string =>
  typeof value === "string" && !!value.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const number = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
const hasRates = (value: unknown) => record(value)
  && [value.input, value.output, value.cacheRead, value.cacheWrite].every(number)

function isInactiveModel(value: unknown): value is InactiveModel {
  if (!record(value) || !safeText(value.id) || !safeText(value.name)
    || !safeText(value.type) || value.type === "chat") return false
  if (![value.contextWindow, value.maxTokens, value.maxInputs].every(
    (limit) => limit === undefined || number(limit),
  )) return false
  const { cost } = value
  if (cost === undefined) return true
  if (!record(cost) || cost.known !== true || !hasRates(cost)) return false
  return cost.tiers === undefined || (Array.isArray(cost.tiers)
    && cost.tiers.every((tier: unknown) => record(tier) && number(tier.inputTokensAbove) && hasRates(tier)))
}

function readInactiveModels(): ReadonlyArray<InactiveModel> {
  const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent")
  try {
    const value: unknown = JSON.parse(readFileSync(join(dir, "maximal-inactive-models.json"), "utf8"))
    if (!Array.isArray(value)) return []
    return value.filter(isInactiveModel).sort((a, b) =>
      Number(b.type === "decisions") - Number(a.type === "decisions")
      || a.name.localeCompare(b.name, "en"),
    )
  } catch {
    // Optional sidecar: an absent or malformed list must never break the picker.
    return []
  }
}

function hideProviderHint(selector: object): void {
  if (!("children" in selector) || !Array.isArray(selector.children)) return
  const children: Array<unknown> = selector.children
  const hint = "Only showing models from configured providers. Use /login to add providers."
  const index = children.findIndex((child) => record(child)
    && typeof child.text === "string" && child.text.includes(hint))
  if (index < 0) return
  // Remove its adjacent spacer only when the native search input follows it.
  const spacer = children[index + 1]
  const followedBySearch = "searchInput" in selector && children[index + 2] === selector.searchInput
  children.splice(index, record(spacer) && spacer.lines === 1 && followedBySearch ? 2 : 1)
}

function transientRefreshNotice() {
  const scheduled = new WeakSet<object>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  return {
    show(selector: object) {
      if (!record(selector) || scheduled.has(selector)
        || selector.refreshStatusSuccess !== true
        || selector.refreshStatusMessage !== "Model catalogs refreshed.") return
      scheduled.add(selector)
      const timer = setTimeout(() => {
        timers.delete(timer)
        if (selector.closed || selector.refreshStatusMessage !== "Model catalogs refreshed.") return
        const tui = selector.tui
        if (!record(tui) || typeof tui.requestRender !== "function"
          || typeof selector.updateList !== "function") return
        selector.refreshStatusMessage = ""
        selector.updateList()
        tui.requestRender()
      }, 2000)
      timers.add(timer)
    },
    dispose() {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
  }
}

/** Shared by terminal and desktop hosts; no requests, credentials or model mutations. */
export default function modelPicker(pi: ExtensionAPI) {
  let restore: (() => void) | undefined
  let notice = transientRefreshNotice()
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return
    restore?.()
    notice.dispose()
    notice = transientRefreshNotice()
    try {
      // Read the theme at render time so /theme changes apply without a reload.
      restore = installPickerRenderer(ModelSelectorComponent.prototype, {
        fg: (token, text) => ctx.ui.theme.fg(token, text),
        selected: (text) => highlight(ctx.ui.theme, text),
        bold: (text) => ctx.ui.theme.bold(text),
        truncate: (text, width) => truncateToWidth(text, width, "…"),
        measure: visibleWidth,
      }, {
        inactiveModels: readInactiveModels(),
        keyMatches: (data, action) => getKeybindings().matches(data, action),
        prepare: (selector) => {
          hideProviderHint(selector)
          notice.show(selector)
        },
      })
    } catch (error) {
      ctx.ui.notify(
        `Model-price display unavailable; native picker retained: ${String(error)}`,
        "warning",
      )
    }
  })
  pi.on("session_shutdown", () => {
    notice.dispose()
    restore?.()
    restore = undefined
  })
}
