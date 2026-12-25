import type { ProviderQuotaWindow } from "@stuffbucket/maximal-plugin-sdk"
import type {
  PluginSettingsCommit,
  PluginSettingsRevision,
} from "@stuffbucket/maximal-plugin-sdk/runtime"

import { z } from "zod"

/**
 * Shapes of the host's replies to the runner's reverse RPC calls. The host is
 * a separate process, so each reply is validated here instead of asserted into
 * the SDK type. `satisfies z.ZodType<...>` ensures each parsed output remains
 * assignable to its SDK type; optional SDK fields still need to be added here.
 */

const SettingsRevisionSchema = z.object({
  pluginId: z.string(),
  revision: z.number().int(),
  epoch: z.number().int(),
  text: z.string().optional(),
}) satisfies z.ZodType<PluginSettingsRevision>

const SettingsCommitSchema = z.object({
  pluginId: z.string(),
  revision: z.number().int(),
  epoch: z.number().int(),
  text: z.string(),
}) satisfies z.ZodType<PluginSettingsCommit>

const QuotaWindowSchema = z.object({
  provider: z.string(),
  id: z.string(),
  label: z.string(),
  unit: z.string(),
  used: z.number().optional(),
  limit: z.number().optional(),
  percentRemaining: z.number().optional(),
  resetsAt: z.string().optional(),
  kind: z.enum(["fixed", "rolling"]).optional(),
  durationMs: z.number().optional(),
  scope: z
    .object({
      models: z.array(z.string()).optional(),
      modelClass: z.string().optional(),
    })
    .optional(),
  overage: z
    .object({
      used: z.number().optional(),
      permitted: z.boolean().optional(),
    })
    .optional(),
  observedAt: z.string(),
  source: z.enum(["header", "endpoint"]),
}) satisfies z.ZodType<ProviderQuotaWindow>

const SettingsCommitsSchema = z.array(SettingsCommitSchema)
const QuotaWindowsSchema = z.array(QuotaWindowSchema)

function parseReply<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) {
    throw new Error(`${what} is invalid: ${z.prettifyError(parsed.error)}`)
  }
  return parsed.data
}

export const parseSettingsRevision = (
  value: unknown,
): Readonly<PluginSettingsRevision> =>
  parseReply(SettingsRevisionSchema, value, "Settings snapshot")

export const parseSettingsCommit = (
  value: unknown,
): Readonly<PluginSettingsCommit> =>
  parseReply(SettingsCommitSchema, value, "Settings commit")

export const parseSettingsCommits = (
  value: unknown,
): ReadonlyArray<PluginSettingsCommit> =>
  parseReply(SettingsCommitsSchema, value, "Transaction commits")

export const parseQuotaWindows = (
  value: unknown,
): ReadonlyArray<ProviderQuotaWindow> =>
  parseReply(QuotaWindowsSchema, value, "Provider quota windows")
