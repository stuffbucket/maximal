/**
 * App Permission changes, for open MCP sessions to re-list their tools.
 * `pluginId` is the connector whose row changed, or `MAXIMAL_MCP_ID` for
 * Maximal's own tools; `accessIds`, when known, are the apps and connections
 * whose permission changed (absent: any of them may have).
 */
type PluginAccessListener = (
  pluginId: string,
  accessIds: ReadonlyArray<string> | undefined,
) => void

const listeners = new Set<PluginAccessListener>()

export function subscribePluginAccessChanges(
  listener: PluginAccessListener,
): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyPluginAccessChanged(
  pluginId: string,
  accessIds?: ReadonlyArray<string>,
): void {
  for (const listener of listeners) listener(pluginId, accessIds)
}
