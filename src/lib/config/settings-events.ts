/**
 * Settings event bus (ADR-0007) — the producer side of the shell's live
 * update channel. Replaces the shell's per-section poll loops: instead of
 * the Tauri webview re-fetching `/settings/api/*` every couple of seconds,
 * the sidecar pushes a typed event the instant observable state changes and
 * the shell renders it.
 *
 * This module is intentionally tiny and dependency-light (only the generic
 * EventBus + the wire types) so producers across the codebase can publish
 * without importing the SSE route or the shell. The SSE adapter in
 * `src/routes/settings/events.ts` is the sole consumer; it subscribes here
 * and writes each event out to the connected shell.
 *
 * Initial scope is `auth.changed` (the sign-in smoothness win). The map is
 * shaped to grow — accounts.changed, apps.changed, clients.changed,
 * upstream.rejection, boot.state — per ADR-0007's event list, each payload
 * being the same shape its corresponding GET endpoint returns.
 */

import type {
  AuthStatus,
  BudgetStatusResponse,
  PluginsListResponse,
  PresenceStatus,
  ModelfilesListResponse,
} from "~/lib/config/settings-types"

import { EventBus } from "~/lib/runtime-state/event-bus"

export interface SettingsEventMap {
  /** The full new auth status, identical to GET /settings/api/auth/github/status. */
  "auth.changed": AuthStatus
  /** A plugin's lifecycle, status, tools or client choice changed; identical
   *  to GET /settings/api/plugins. */
  "plugins.changed": PluginsListResponse
  /** A limit was added, changed or removed, or one crossed its warning
   *  threshold; identical to GET /settings/api/budget. */
  "budget.changed": BudgetStatusResponse
  /** The lock state a consumer sees changed (locked, unlocked, or known
   *  to unknown and back); identical to GET /settings/api/presence. Not
   *  sent for idle time alone. */
  "presence.changed": PresenceStatus
  /** A Modelfile was added, changed, moved or removed, or its status
   *  changed; identical to GET /settings/api/modelfiles. */
  "modelfiles.changed": ModelfilesListResponse
}

export const settingsEventBus = new EventBus<SettingsEventMap>()

/**
 * Projector indirection (cycle-breaker). The canonical `AuthStatus` is built
 * by `auth-controller.getAuthStatus()`, which imports `state`. But `state`
 * itself needs to emit `auth.changed` when the upstream-rejection sidecar
 * changes mid-session (that field rides on the auth status). A direct
 * `state → auth-controller` import would be a cycle, so instead the
 * controller registers its projector here at module load, and ANY producer
 * (the controller's own transitions, or state.ts on a rejection change)
 * calls `emitAuthChanged()` to publish the current snapshot.
 *
 * No-op until the projector is registered (e.g. a rejection recorded before
 * the controller module has loaded) — best-effort, never throws.
 */
let authStatusProjector: (() => AuthStatus) | null = null

export function registerAuthStatusProjector(project: () => AuthStatus): void {
  authStatusProjector = project
}

export function emitAuthChanged(): void {
  if (authStatusProjector) {
    settingsEventBus.publish("auth.changed", authStatusProjector())
  }
}
