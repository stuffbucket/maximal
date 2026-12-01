import os from "node:os"
import path from "node:path"

export interface PiAgentDirectoryOptions {
  explicit?: string
  persisted?: string
  environment?: string
  homeDirectory?: string
}

export class PiDirectoryError extends Error {
  readonly directory: string

  constructor(directory: string) {
    super("Pi's configuration directory must be an absolute path")
    this.directory = directory
  }
}

export function piAgentDirectoryInput(
  options: PiAgentDirectoryOptions = {},
): string {
  const homeDirectory = options.homeDirectory ?? os.homedir()
  return (
    options.explicit
    ?? options.persisted
    ?? (options.environment || undefined)
    ?? path.join(homeDirectory, ".pi", "agent")
  )
}

/** Resolve Pi's agent directory without treating an empty env value as a path. */
export function resolvePiAgentDirectory(
  options: PiAgentDirectoryOptions = {},
): string {
  const homeDirectory = options.homeDirectory ?? os.homedir()
  const input = piAgentDirectoryInput({ ...options, homeDirectory })
  let expanded = input
  if (input === "~") expanded = homeDirectory
  else if (input.startsWith("~/") || input.startsWith("~\\"))
    expanded = path.join(homeDirectory, input.slice(2))
  if (!path.isAbsolute(expanded)) throw new PiDirectoryError(input)
  return path.resolve(expanded)
}
