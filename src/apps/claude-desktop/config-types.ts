/** Values Maximal manages in a Claude Desktop third-party profile. */
export interface GatewayProfileValues {
  inferenceProvider: "gateway"
  inferenceGatewayBaseUrl: string
  inferenceGatewayApiKey: string
  inferenceGatewayAuthScheme: "bearer" | "x-api-key"
  disableDeploymentModeChooser: boolean
  coworkEgressAllowedHosts: Array<string>
  allowedWorkspaceFolders: Array<string>
  disableEssentialTelemetry: boolean
  disableNonessentialTelemetry: boolean
  disableNonessentialServices: boolean
  disableAutoUpdates: boolean
  isLocalDevMcpEnabled: boolean
  isDesktopExtensionEnabled: boolean
  isDesktopExtensionDirectoryEnabled: boolean
  isDesktopExtensionSignatureRequired: boolean
  isClaudeCodeForDesktopEnabled: boolean
}

export type ConfigLibraryConflict =
  | "cleanup-required"
  | "foreign-gateway-profile"
  | "other-maximal-config"
  | "unreadable-profile"

export interface ApplyConfigLibraryOptions {
  /** Replace routing owned by another valid Maximal profile when its endpoint
   *  differs; an intact marker at this process's bound endpoint is reclaimed. */
  overrideOtherMaximal?: boolean
  /** Switch Desktop away from a readable gateway profile Maximal doesn't
   *  own. That profile is never written; the snapshot switches back on
   *  revert. Unreadable files and other profiles' markers still refuse. */
  overrideForeignGateway?: boolean
}

export interface ApplyConfigLibraryResult {
  dir: string
  profileId: string
  wrote: boolean
  ensuredWorkspaceFolders: Array<string>
  /** Set when enable was refused and nothing was written. */
  conflict: ConfigLibraryConflict | null
}
