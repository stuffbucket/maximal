/**
 * What Settings shows for each plugin: `PluginView` (list item) and
 * `PluginDetailView` (one plugin with its config and full tools), built from
 * the gateway's snapshot plus the user's client connections and the
 * plugin's MCP endpoint URL. Shared by `/settings/api/plugins` and the
 * `plugins.changed` event.
 *
 * Views are built field by field (never by spreading the snapshot), so
 * nothing the wire contract doesn't declare — auth client ids, authorities,
 * scopes — can leak, even on the SSE path that skips `respondValidated`.
 */

import type {
  PluginClientContribution,
  PluginGateway,
  PluginSnapshot,
  PluginToolView as GatewayToolView,
} from "@stuffbucket/maximal-plugin-sdk/gateway"

import type {
  MaximalToolsView,
  PluginAccessView,
  PluginClientView,
  PluginConnectorInfo,
  PluginDetailView,
  PluginManifestView,
  PluginsListResponse,
  PluginToolCounts,
  PluginToolView,
  PluginView,
} from "~/lib/config/settings-types"

import { MAXIMAL_MCP_ID } from "~/lib/api-reference/maximal-api"
import { type AppConfig, getConfig } from "~/lib/config/config"

import {
  PLUGIN_CLIENT_NAMES,
  pluginAppAccessId,
  pluginClientForApiKeyLabel,
  pluginConnectionAccessId,
} from "./access"
import { pluginClientDriver } from "./clients/drivers"
import { type PluginClientConfigurator, pluginMcpUrl } from "./clients/sync"
import { productionGenerationManagerOf } from "./runner/generation-manager"
import {
  pluginClientPermission,
  pluginClients,
  pluginConnectionPermission,
} from "./settings"

interface ClientOption {
  contribution: PluginClientContribution
  configurator?: PluginClientConfigurator
}

interface ClientAvailability {
  option: ClientOption
  available: boolean
}

/** Resolve projected data against the small parent-owned driver table. */
function clientAvailability(gateway: PluginGateway): Array<ClientAvailability> {
  return gateway.pluginClientContributions().map((contribution) => {
    const configurator = pluginClientDriver(contribution)
    let available = false
    try {
      available = configurator?.available() ?? false
    } catch {
      // Unreadable config: shown as unavailable.
    }
    return { option: { contribution, configurator }, available }
  })
}

/** The client's own setup of the connector, which Maximal defers to. */
function standaloneIn(
  configurator: PluginClientConfigurator | undefined,
  id: string,
): PluginClientView["standalone"] {
  try {
    return configurator?.standalone(id)
  } catch {
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A connector's upstream URL in effect: its config's `endpoint` override
 *  (the connector-kit config convention) when it is an http(s) URL, else
 *  the manifest default. */
function effectiveEndpoint(snapshot: PluginSnapshot, fallback: string): string {
  const override = isRecord(snapshot.config) ? snapshot.config.endpoint : null
  if (typeof override !== "string") return fallback
  try {
    const { protocol } = new URL(override)
    return protocol === "http:" || protocol === "https:" ? override : fallback
  } catch {
    return fallback
  }
}

function connectorInfo(
  snapshot: PluginSnapshot,
): PluginConnectorInfo | undefined {
  const connector = snapshot.manifest.connector
  if (snapshot.kind !== "connector" || !connector) return undefined
  return {
    transport: connector.transport,
    endpoint: effectiveEndpoint(snapshot, connector.endpoint),
    auth: { type: connector.auth.type },
    ...(connector.terms ?
      {
        terms: {
          url: connector.terms.url,
          ...(connector.terms.label === undefined ?
            {}
          : { label: connector.terms.label }),
        },
      }
    : {}),
  }
}

function manifestView(snapshot: PluginSnapshot): PluginManifestView {
  const { manifest } = snapshot
  const connector = connectorInfo(snapshot)
  return {
    id: manifest.id,
    kind: manifest.kind,
    displayName: manifest.displayName,
    description: manifest.description,
    ...(manifest.homepage === undefined ? {} : { homepage: manifest.homepage }),
    ...(connector ? { connector } : {}),
  }
}

function toolCounts(tools: ReadonlyArray<GatewayToolView>): PluginToolCounts {
  const byGroup = { "read-only": 0, "write-delete": 0, other: 0 }
  for (const tool of tools) byGroup[tool.group] += 1
  return { total: tools.length, byGroup }
}

function toolView(tool: GatewayToolView): PluginToolView {
  return {
    name: tool.name,
    ...(tool.title === undefined ? {} : { title: tool.title }),
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(tool.outputSchema === undefined ?
      {}
    : { outputSchema: tool.outputSchema }),
    ...(tool.annotations === undefined ?
      {}
    : { annotations: { ...tool.annotations } }),
    group: tool.group,
    permission: tool.permission,
    permissionSource: tool.permissionSource,
  }
}

interface ViewContext {
  config: AppConfig
  clients: Array<ClientAvailability>
  runnerWaitingReason?: string
}

function runnerWaitingReason(gateway: PluginGateway): string | undefined {
  const manager = productionGenerationManagerOf(gateway)
  if (!manager) return undefined
  const availability = manager
    .diagnostics()
    .generations.find((g) => g.active)?.availability
  if (!availability || availability === "active") return undefined
  switch (availability) {
    case "starting":
    case "backing-off": {
      return "Plugin runtime is restarting."
    }
    case "circuit-open": {
      return "Plugin runtime stopped and needs restart."
    }
    case "shutting-down":
    case "stopped": {
      return "Plugin runtime is stopped."
    }
    default: {
      return "Plugin runtime is unavailable."
    }
  }
}

function appUnavailableReason(
  unavailableReason: string | undefined,
  configurator: PluginClientConfigurator | undefined,
): Pick<PluginAccessView, "reasonKind" | "reason"> {
  if (unavailableReason) {
    return { reasonKind: "custom", reason: unavailableReason }
  }
  if (!configurator) return { reasonKind: "unsupported" }
  const reason = configurator.unavailableReason()
  return reason.kind === "custom" ?
      { reasonKind: "custom", reason: reason.reason }
    : { reasonKind: "app-off" }
}

function legacyClientUnavailableReason(
  name: string,
  unavailableReason: string | undefined,
  configurator: PluginClientConfigurator | undefined,
): string {
  if (unavailableReason) return unavailableReason
  const reason = configurator?.unavailableReason()
  if (reason?.kind === "custom") return reason.reason
  if (reason?.kind === "app-off") {
    return `Turn on ${name} in Maximal first.`
  }
  return "This app can't receive connectors from Maximal yet."
}

function accessViews(
  pluginId: string,
  { config, clients }: ViewContext,
): Array<PluginAccessView> {
  const apps = clients.map(({ option, available }): PluginAccessView => {
    const { contribution, configurator } = option
    const { clientId, unavailableReason } = contribution
    // Maximal's own tools are no service a client could run without it.
    const standalone =
      pluginId === MAXIMAL_MCP_ID ? undefined : (
        standaloneIn(configurator, pluginId)
      )
    return {
      id: pluginAppAccessId(clientId),
      kind: "app",
      name: PLUGIN_CLIENT_NAMES[clientId],
      permission: pluginClientPermission(config, pluginId, clientId),
      available,
      ...(available ?
        {}
      : appUnavailableReason(unavailableReason, configurator)),
      clientId,
      ...(standalone ? { standalone } : {}),
    }
  })
  const connections = (config.auth?.apiKeyEntries ?? []).flatMap(
    (entry): Array<PluginAccessView> => {
      // App-managed keys are represented by their app row, not duplicated as
      // an implementation-detail connection.
      if (pluginClientForApiKeyLabel(entry.label)) return []
      return [
        {
          id: pluginConnectionAccessId(entry.id),
          kind: "connection",
          name: entry.label,
          permission: pluginConnectionPermission(config, pluginId, entry.id),
          available: entry.enabled,
          ...(entry.enabled ? {} : { reasonKind: "generic" }),
        },
      ]
    },
  )
  return [...apps, ...connections]
}

function viewLifecycle(
  snapshot: PluginSnapshot,
  runnerWaitingReason: string | undefined,
): {
  lifecycle: PluginView["lifecycle"]
  runtimeWaitingReason: string | undefined
} {
  const runtimeWaitingReason =
    snapshot.enabled && snapshot.lifecycle === "active" ?
      runnerWaitingReason
    : undefined
  return {
    lifecycle: runtimeWaitingReason ? "waiting" : snapshot.lifecycle,
    runtimeWaitingReason,
  }
}

function waitingFields(
  snapshot: PluginSnapshot,
  lifecycle: PluginView["lifecycle"],
  runtimeWaitingReason: string | undefined,
): Pick<PluginView, "waitingForServices" | "waitingReason"> {
  if (runtimeWaitingReason) return { waitingReason: runtimeWaitingReason }
  if (lifecycle !== "waiting") return {}
  return {
    ...(snapshot.waitingForServices === undefined ?
      {}
    : { waitingForServices: [...snapshot.waitingForServices] }),
    ...(snapshot.waitingReason === undefined ?
      {}
    : { waitingReason: snapshot.waitingReason }),
  }
}

function toView(
  snapshot: PluginSnapshot,
  tools: ReadonlyArray<GatewayToolView>,
  { config, clients, runnerWaitingReason }: ViewContext,
): PluginView {
  // Only connectors are served over MCP (`/mcp/<id>`), so only they have an
  // endpoint and client connections.
  const isConnector = snapshot.kind === "connector"
  const selected = pluginClients(config, snapshot.id)
  const { lifecycle, runtimeWaitingReason } = viewLifecycle(
    snapshot,
    runnerWaitingReason,
  )
  return {
    id: snapshot.id,
    kind: snapshot.kind,
    // Expose provenance class only; an external module's specifier is private.
    source: snapshot.source.type,
    displayName: snapshot.displayName,
    description: snapshot.description,
    ...(snapshot.homepage === undefined ? {} : { homepage: snapshot.homepage }),
    manifest: manifestView(snapshot),
    enabled: snapshot.enabled,
    lifecycle,
    ...(snapshot.lifecycle === "failed" && snapshot.error !== undefined ?
      { error: snapshot.error }
    : {}),
    ...waitingFields(snapshot, lifecycle, runtimeWaitingReason),
    ...(snapshot.status === undefined || runtimeWaitingReason ?
      {}
    : { status: snapshot.status }),
    toolCounts: toolCounts(tools),
    toolsSource: snapshot.toolsSource,
    clients:
      isConnector ?
        clients.map(({ option, available }): PluginClientView => {
          const { contribution, configurator } = option
          const { clientId, unavailableReason } = contribution
          const standalone = standaloneIn(configurator, snapshot.id)
          return {
            id: clientId,
            selected: selected.includes(clientId),
            available,
            ...(available ?
              {}
            : {
                reason: legacyClientUnavailableReason(
                  PLUGIN_CLIENT_NAMES[clientId],
                  unavailableReason,
                  configurator,
                ),
              }),
            ...(standalone ? { standalone } : {}),
          }
        })
      : [],
    access: isConnector ? accessViews(snapshot.id, { config, clients }) : [],
    endpoint: isConnector ? pluginMcpUrl(snapshot.id) : "",
  }
}

function toDetail(
  snapshot: PluginSnapshot,
  tools: ReadonlyArray<GatewayToolView>,
  view: PluginView,
): PluginDetailView {
  return {
    ...view,
    settingsVersion: snapshot.settingsVersion,
    ...(isRecord(snapshot.config) ? { config: snapshot.config } : {}),
    ...(snapshot.configSchema === undefined ?
      {}
    : { configSchema: snapshot.configSchema }),
    tools: tools.map((tool) => toolView(tool)),
    ...(snapshot.catalogUpdatedAt === undefined ?
      {}
    : { catalogUpdatedAt: snapshot.catalogUpdatedAt }),
  }
}

function safeToolViews(
  gateway: PluginGateway,
  id: string,
): Array<GatewayToolView> {
  try {
    return gateway.toolViews(id)
  } catch {
    // Raced with an unknown id; the snapshot lookup reports it.
    return []
  }
}

export function listPluginViews(
  gateway: PluginGateway,
): Promise<PluginsListResponse> {
  const clients = clientAvailability(gateway)
  const config = getConfig()
  const runtimeWaitingReason = runnerWaitingReason(gateway)
  return Promise.resolve({
    plugins: gateway.list().map((snapshot) =>
      toView(snapshot, safeToolViews(gateway, snapshot.id), {
        config,
        clients,
        ...(runtimeWaitingReason === undefined ?
          {}
        : { runnerWaitingReason: runtimeWaitingReason }),
      }),
    ),
  })
}

export function pluginDetailView(
  gateway: PluginGateway,
  id: string,
): Promise<PluginDetailView | undefined> {
  const clients = clientAvailability(gateway)
  const snapshot = gateway.get(id)
  if (!snapshot) return Promise.resolve(undefined)
  const tools = safeToolViews(gateway, id)
  const runtimeWaitingReason = runnerWaitingReason(gateway)
  return Promise.resolve(
    toDetail(
      snapshot,
      tools,
      toView(snapshot, tools, {
        config: getConfig(),
        clients,
        ...(runtimeWaitingReason === undefined ?
          {}
        : { runnerWaitingReason: runtimeWaitingReason }),
      }),
    ),
  )
}

/** The App Permissions row of Maximal's own MCP tools (`maximal_api`). */
export function maximalToolsView(gateway: PluginGateway): MaximalToolsView {
  const context: ViewContext = {
    config: getConfig(),
    clients: clientAvailability(gateway),
  }
  return {
    access: accessViews(MAXIMAL_MCP_ID, context),
    endpoint: pluginMcpUrl(MAXIMAL_MCP_ID),
  }
}
