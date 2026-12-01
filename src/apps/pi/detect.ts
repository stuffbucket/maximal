import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { z } from "zod"

import { resolvePiAgentDirectory } from "~/apps/pi/paths"
import { parseJsonText } from "~/lib/platform/json-text"

const Manifest = z.object({
  name: z.enum([
    "@earendil-works/pi-coding-agent",
    "@mariozechner/pi-coding-agent",
  ]),
  version: z.string().min(1),
  bin: z.union([z.string(), z.object({ pi: z.string() })]),
})

export interface PiInstallation {
  path: string
  version: string
}
type DiscoveryFileSystem = Pick<
  typeof fs,
  "openSync" | "fstatSync" | "readSync" | "closeSync"
>
interface DetectOptions {
  homeDir?: string
  pathEnv?: string
  platform?: NodeJS.Platform
  appDataDir?: string
  agentDirectory?: string
  fileSystem?: DiscoveryFileSystem
}
const manifests = new Map<
  string,
  { stamp: string; value: z.infer<typeof Manifest> | null }
>()

function readBoundedText(
  descriptor: number,
  maxBytes: number,
  fileSystem: DiscoveryFileSystem,
): string | null {
  const buffer = Buffer.allocUnsafe(maxBytes + 1)
  let length = 0
  while (length < buffer.length) {
    const bytesRead = fileSystem.readSync(
      descriptor,
      buffer,
      length,
      buffer.length - length,
      length,
    )
    if (bytesRead === 0) break
    length += bytesRead
  }
  if (length > maxBytes) return null
  return buffer.toString("utf8", 0, length)
}

function withBoundedFile<T>(
  filePath: string,
  options: {
    maxBytes: number
    fileSystem: DiscoveryFileSystem
    use: (descriptor: number, stat: fs.Stats) => T
  },
): T | null {
  const { maxBytes, fileSystem, use } = options
  let descriptor: number
  try {
    descriptor = fileSystem.openSync(filePath, "r")
  } catch {
    return null
  }
  try {
    const stat = fileSystem.fstatSync(descriptor)
    if (!stat.isFile() || stat.size > maxBytes) return null
    return use(descriptor, stat)
  } catch {
    return null
  } finally {
    try {
      fileSystem.closeSync(descriptor)
    } catch {
      /* Best effort after a failed metadata read. */
    }
  }
}

function manifestAt(filePath: string, fileSystem: DiscoveryFileSystem) {
  return withBoundedFile(filePath, {
    maxBytes: 131072,
    fileSystem,
    use: (descriptor, stat) => {
      const stamp = `${stat.mtimeMs}:${stat.size}`
      const cached = manifests.get(filePath)
      if (cached?.stamp === stamp) return cached.value
      const text = readBoundedText(descriptor, 131072, fileSystem)
      if (text === null) return null
      const raw = parseJsonText(text)
      const parsed = Manifest.safeParse(raw)
      const value = parsed.success ? parsed.data : null
      if (manifests.size >= 128) manifests.clear()
      manifests.set(filePath, { stamp, value })
      return value
    },
  })
}

function managedVersion(
  agentDirectory: string,
  fileSystem: DiscoveryFileSystem,
): string | null {
  return withBoundedFile(
    path.join(agentDirectory, "install", "current-version"),
    {
      maxBytes: 128,
      fileSystem,
      use: (descriptor) => {
        const text = readBoundedText(descriptor, 128, fileSystem)
        if (text === null) return null
        const version = text.split("\n", 1)[0]
        if (
          !version
          || version === "."
          || version === ".."
          || !/^[\w.+-]+$/u.test(version)
        )
          return null
        return version
      },
    },
  )
}

function identifyManagedLauncher(
  realPath: string,
  platform: NodeJS.Platform,
  fileSystem: DiscoveryFileSystem,
): PiInstallation | null {
  const expectedName = platform === "win32" ? "pi.cmd" : "pi"
  if (
    path.basename(realPath).toLowerCase() !== expectedName
    || path.basename(path.dirname(realPath)) !== "bin"
  )
    return null
  const agentDirectory = path.dirname(path.dirname(realPath))
  const version = managedVersion(agentDirectory, fileSystem)
  if (!version) return null
  const release = path.join(
    agentDirectory,
    "install",
    "releases",
    version,
    "node_modules",
  )
  for (const name of Manifest.shape.name.options) {
    const manifest = manifestAt(
      path.join(release, name, "package.json"),
      fileSystem,
    )
    if (manifest?.version === version) return { path: realPath, version }
  }
  return null
}

function identify(
  candidate: string,
  platform: NodeJS.Platform,
  fileSystem: DiscoveryFileSystem,
): PiInstallation | null {
  try {
    const realPath = fs.realpathSync(candidate)
    if (!fs.statSync(realPath).isFile()) return null
    if (platform !== "win32") fs.accessSync(realPath, fs.constants.X_OK)
    const managed = identifyManagedLauncher(realPath, platform, fileSystem)
    if (managed) return managed
    let directory = path.dirname(realPath)
    for (let depth = 0; depth < 3; depth += 1) {
      const manifest = manifestAt(
        path.join(directory, "package.json"),
        fileSystem,
      )
      if (manifest) return { path: realPath, version: manifest.version }
      directory = path.dirname(directory)
    }
  } catch {
    /* Missing or inaccessible is not an installation. */
  }
  return null
}

function candidatesIn(
  directory: string,
  platform: NodeJS.Platform,
  fileSystem: DiscoveryFileSystem,
): Array<string> {
  if (platform !== "win32") return [path.join(directory, "pi")]
  const candidates = [
    path.join(directory, "pi.exe"),
    path.join(directory, "pi.cmd"),
  ]
  for (const name of Manifest.shape.name.options) {
    const root = path.join(directory, "node_modules", name)
    const manifest = manifestAt(path.join(root, "package.json"), fileSystem)
    if (!manifest) continue
    const bin =
      typeof manifest.bin === "string" ? manifest.bin : manifest.bin.pi
    candidates.push(path.resolve(root, bin))
  }
  return candidates
}

function addAgentDirectory(
  directories: Set<string>,
  agentDirectory: string | undefined,
  homeDirectory: string,
): void {
  if (!agentDirectory) return
  try {
    directories.add(
      path.join(
        resolvePiAgentDirectory({
          explicit: agentDirectory,
          homeDirectory,
        }),
        "bin",
      ),
    )
  } catch {
    /* Invalid configuration is surfaced by the Pi app, not discovery. */
  }
}

/** Identify official Pi packages by local metadata, never by executing a program named `pi`. */
export function detectPiInstallations(
  options: DetectOptions = {},
): Array<PiInstallation> {
  const platform = options.platform ?? process.platform
  const fileSystem = options.fileSystem ?? fs
  const home = options.homeDir ?? os.homedir()
  const separator = platform === "win32" ? ";" : ":"
  const directories = new Set(
    (options.pathEnv ?? process.env.PATH ?? "")
      .split(separator)
      .filter(Boolean),
  )
  directories.add(path.join(home, ".local", "bin"))
  directories.add(path.join(home, ".npm-global", "bin"))
  directories.add(path.join(home, ".pi", "agent", "bin"))
  addAgentDirectory(
    directories,
    options.agentDirectory ?? process.env.PI_CODING_AGENT_DIR,
    home,
  )
  const appData = options.appDataDir ?? process.env.APPDATA
  if (appData) directories.add(path.join(appData, "npm"))
  const candidates = [...directories].flatMap((directory) =>
    candidatesIn(directory, platform, fileSystem),
  )
  // mise's shim is not Pi's identity. Inspect its versioned distributions instead.
  const mise = path.join(home, ".local", "share", "mise", "installs", "pi")
  try {
    for (const version of fs.readdirSync(mise).slice(0, 64))
      candidates.push(
        path.join(mise, version, "pi", platform === "win32" ? "pi.exe" : "pi"),
      )
  } catch {
    /* Not installed through mise. */
  }
  const found = new Map<string, PiInstallation>()
  for (const candidate of candidates) {
    const installation = identify(candidate, platform, fileSystem)
    if (installation) found.set(installation.path, installation)
  }
  return [...found.values()]
}
