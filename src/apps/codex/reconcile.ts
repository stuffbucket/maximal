import consola from "consola"

import {
  CodexConfigConflictError,
  CodexOtherMaximalConfigError,
} from "~/apps/codex/config"
import {
  applyCodexProvider,
  getCodexConfigPath,
  revertCodexProvider,
} from "~/apps/codex/provider"
import {
  clearAppConflict,
  reportAppConflict,
  reportAppOwnedElsewhere,
} from "~/apps/notices"
import { getConfig, writeConfig } from "~/lib/config/config"

export function codexRoutingIntended(): boolean {
  return getConfig().apps?.codex?.enabled === true
}

export function setCodexRoutingIntent(enabled: boolean): void {
  const config = getConfig()
  writeConfig({
    ...config,
    apps: {
      ...config.apps,
      codex: {
        ...config.apps?.codex,
        enabled,
      },
    },
  })
}

export function refreshCodexApiKeyHelper(
  intended: boolean = codexRoutingIntended(),
  filePath: string = getCodexConfigPath(),
  execPath: string = process.execPath,
): void {
  if (!intended) return
  try {
    const result = applyCodexProvider({ filePath, execPath })
    if (result.wrote) {
      consola.info("codex: refreshed API key helper metadata")
    }
  } catch (error) {
    consola.warn("codex: failed to refresh API key helper metadata", error)
  }
}

export function reconcileCodexOnBoot(
  intended: boolean = codexRoutingIntended(),
  filePath: string = getCodexConfigPath(),
  execPath: string = process.execPath,
): void {
  if (!intended) {
    clearAppConflict("codex")
    return
  }
  try {
    const result = applyCodexProvider({ filePath, execPath })
    if (result.wrote) {
      consola.info(
        "codex: applied provider routing on boot" + " (routing intent is on)",
      )
    }
    clearAppConflict("codex")
  } catch (error) {
    if (error instanceof CodexOtherMaximalConfigError) {
      setCodexRoutingIntent(false)
      consola.warn(
        "codex: another Maximal profile owns routing; disabled stale local intent",
      )
      reportAppOwnedElsewhere("codex")
      return
    }
    consola.warn("codex: failed to reconcile provider routing on boot", error)
    reportAppConflict(
      "codex",
      error instanceof CodexConfigConflictError ? "cleanup-required" : "error",
      error instanceof Error ? error.message : String(error),
    )
  }
}

export function reconcileCodexOnShutdown(
  intended: boolean = codexRoutingIntended(),
  filePath: string = getCodexConfigPath(),
): void {
  if (!intended) return
  let result: ReturnType<typeof revertCodexProvider>
  try {
    result = revertCodexProvider({ filePath })
  } catch (error) {
    if (error instanceof CodexOtherMaximalConfigError) {
      setCodexRoutingIntent(false)
      return
    }
    throw error
  }
  if (result.status === "cleanup-required") {
    consola.warn(
      "codex: provider routing requires manual cleanup after shutdown",
      result.reasons,
    )
  } else if (result.wrote) {
    consola.info(
      "codex: removed provider routing for shutdown"
        + " (routing intent persists for next boot)",
    )
  }
}
