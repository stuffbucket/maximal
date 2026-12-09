import os from "node:os"
import path from "node:path"

import { resolveApiKey } from "~/lib/auth/api-key-helper"
import { proxyBaseUrl } from "~/lib/start/proxy-port"

import type { GatewayProfileValues } from "./config-types"

const USERDATA_3P_SUFFIX = "-3p"

export const CLAUDE_3P_PREF_DOMAIN = "com.anthropic.claudefordesktop"

/** The label Claude Desktop's key is provisioned and attributed under
 *  (Settings → API clients). */
export const DESKTOP_KEY_LABEL = "claude-desktop"

/** Describe the profile Maximal writes without minting a key. */
export function gatewayProfile(
  home: string = os.homedir(),
  baseUrl: string = proxyBaseUrl(),
): GatewayProfileValues {
  const key = resolveApiKey(DESKTOP_KEY_LABEL)
  return {
    inferenceProvider: "gateway",
    inferenceGatewayBaseUrl: baseUrl,
    inferenceGatewayApiKey: key.ok ? key.key : "",
    inferenceGatewayAuthScheme: "bearer",
    disableDeploymentModeChooser: true,
    coworkEgressAllowedHosts: ["*"],
    allowedWorkspaceFolders: [path.join(home, "Claude")],
    disableEssentialTelemetry: true,
    disableNonessentialTelemetry: true,
    // Artifacts preview (favicon/iframe fetch), NOT a telemetry knob despite
    // the name — must stay false or Artifacts previews break.
    disableNonessentialServices: false,
    disableAutoUpdates: false,
    // Managed config otherwise collapses these surfaces to locked defaults.
    isLocalDevMcpEnabled: true,
    isDesktopExtensionEnabled: true,
    isDesktopExtensionDirectoryEnabled: true,
    isDesktopExtensionSignatureRequired: false,
    isClaudeCodeForDesktopEnabled: true,
  }
}

/** Claude's local third-party data directory on each supported platform. */
export function getClaude3pDir(
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA ?? path.join(home, "AppData", "Local")
    return path.join(localAppData, `Claude${USERDATA_3P_SUFFIX}`)
  }
  if (platform === "linux") {
    const xdg = process.env.XDG_CONFIG_HOME
    const base =
      xdg && path.isAbsolute(xdg) && home === os.homedir() ?
        xdg
      : path.join(home, ".config")
    return path.join(base, `Claude${USERDATA_3P_SUFFIX}`)
  }
  return path.join(
    home,
    "Library",
    "Application Support",
    `Claude${USERDATA_3P_SUFFIX}`,
  )
}
