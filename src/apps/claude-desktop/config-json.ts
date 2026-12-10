import {
  atomicWriteJson as atomicWriteJsonShared,
  readFileNoFollow,
} from "~/lib/platform/atomic-json"
import { parseJsonText } from "~/lib/platform/json-text"

export function readJsonText(file: string): string | null {
  return readFileNoFollow(
    file,
    () => new Error("refusing to read Claude Desktop config: symbolic link"),
  )
}

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = parseJsonText(raw)
    return (
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ) ?
        (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export function readJsonObject(file: string): Record<string, unknown> | null {
  const raw = readJsonText(file)
  return raw === null ? null : parseJsonObject(raw)
}

/** Guarded private JSON write for Claude Desktop configuration files. */
export function atomicWriteJson(
  file: string,
  value: unknown,
  expectedContent?: string | null,
): void {
  atomicWriteJsonShared(file, value, {
    label: "Claude Desktop config",
    ...(expectedContent !== undefined ? { expectedContent } : {}),
  })
}
