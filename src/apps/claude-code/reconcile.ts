import consola from "consola"

import type { ClaudeAutoTier } from "~/lib/models/claude-auto-models"

import {
  clearAppConflict,
  reportAppConflict,
  reportAppOwnedElsewhere,
} from "~/apps/notices"
import { getConfig, writeConfig } from "~/lib/config/config"
import { subscribeModelCatalogChanged } from "~/lib/runtime-state/state"

import {
  applyProxyBaseUrl,
  getClaudeCodeSettingsPath,
  inspectClaudeCodeRoutingFile,
  revertProxyBaseUrlForShutdown,
} from "./config"

export function claudeCodeRoutingIntended(): boolean {
  return getConfig().apps?.claudeCode?.enabled === true
}

let unsubscribeCatalog: (() => void) | null = null
let catalogSettingsPath: string | null = null

function reconcileCatalogChange(): void {
  reconcileClaudeCodeAutoModels(
    catalogSettingsPath ?? getClaudeCodeSettingsPath(),
  )
}

function ensureCatalogSubscription(filePath: string): void {
  catalogSettingsPath = filePath
  unsubscribeCatalog ??= subscribeModelCatalogChanged(reconcileCatalogChange)
}

function stopCatalogSubscription(): void {
  unsubscribeCatalog?.()
  unsubscribeCatalog = null
}

export function reconcileClaudeCodeAutoModels(
  filePath: string = getClaudeCodeSettingsPath(),
  options: {
    claimAutoModels?: ReadonlySet<ClaudeAutoTier>
    throwOnError?: boolean
  } = {},
): void {
  if (!claudeCodeRoutingIntended()) return
  try {
    const result = applyProxyBaseUrl(filePath, undefined, options)
    if (
      options.throwOnError
      && result.skippedReason
      && result.skippedReason !== "already-ours"
    ) {
      throw new Error(
        `Could not reconcile Claude Code model settings: ${result.skippedReason}`,
      )
    }
  } catch (error) {
    if (options.throwOnError) throw error
    consola.warn("claude-code: failed to reconcile model settings", error)
  }
}

/**
 * Persist the durable routing-intent flag (`config.apps.claudeCode.enabled`)
 * that boot/shutdown reconciliation gates on. Co-located with its reader
 * (`claudeCodeRoutingIntended`) so the intent has a SINGLE owner: both the CLI
 * (`maximal app claude-code --enable/--disable`) and the Settings HTTP route
 * flow through `claudeCodeApp.enable()/disable()`, which call this — nothing
 * else writes the flag. Round-trips through `writeConfig` so the merge is
 * validated and the in-memory cache stays consistent.
 */
export function setClaudeCodeRoutingIntent(enabled: boolean): void {
  const config = getConfig()
  writeConfig({
    ...config,
    apps: {
      ...config.apps,
      claudeCode: {
        ...config.apps?.claudeCode,
        enabled,
      },
    },
  })
}

export function refreshClaudeCodeApiKeyHelper(
  intended: boolean = claudeCodeRoutingIntended(),
  filePath: string = getClaudeCodeSettingsPath(),
): void {
  if (!intended) return
  try {
    const result = applyProxyBaseUrl(filePath)
    if (result.wrote) {
      consola.info("claude-code: refreshed apiKeyHelper after API key change")
    }
  } catch (err) {
    consola.warn("claude-code: failed to refresh apiKeyHelper", err)
  }
}

export function reconcileClaudeCodeOnBoot(
  intended: boolean = claudeCodeRoutingIntended(),
  filePath: string = getClaudeCodeSettingsPath(),
): void {
  ensureCatalogSubscription(filePath)
  if (!intended) {
    clearAppConflict("claude-code")
    return
  }
  try {
    const inspection = inspectClaudeCodeRoutingFile(filePath)
    if (inspection.conflict === "other-maximal-config") {
      setClaudeCodeRoutingIntent(false)
      consola.warn(
        "claude-code: another Maximal profile owns routing; disabled stale local intent",
      )
      reportAppOwnedElsewhere("claude-code")
      return
    }
    const result = applyProxyBaseUrl(filePath)
    if (result.wrote) {
      consola.info(
        "claude-code: re-applied proxy base URL on boot (routing intent is on)",
      )
    }
    if (!result.skippedReason || result.skippedReason === "already-ours") {
      clearAppConflict("claude-code")
      return
    }
    consola.warn(
      `claude-code: routing intent is on, but ${filePath} wasn't updated (${result.skippedReason}); left it untouched`,
    )
    reportAppConflict(
      "claude-code",
      result.skippedReason,
      `${result.skippedReason} in ${filePath}`,
    )
  } catch (err) {
    consola.warn("claude-code: failed to reconcile base URL on boot", err)
    reportAppConflict(
      "claude-code",
      "error",
      err instanceof Error ? err.message : String(err),
    )
  }
}

export function reconcileClaudeCodeOnShutdown(
  intended: boolean = claudeCodeRoutingIntended(),
  filePath: string = getClaudeCodeSettingsPath(),
): void {
  stopCatalogSubscription()
  if (!intended) return
  const result = revertProxyBaseUrlForShutdown(filePath)
  if (result.wrote) {
    consola.info(
      "claude-code: removed proxy base URL for shutdown"
        + " (routing intent persists for next boot)",
    )
  }
}
