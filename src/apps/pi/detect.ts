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
interface DetectOptions {
  homeDir?: string
  pathEnv?: string
  platform?: NodeJS.Platform
  appDataDir?: string
  agentDirectory?: string
}
const manifests = new Map<
  string,
  { stamp: string; value: z.infer<typeof Manifest> | null }
>()

function manifestAt(filePath: string) {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size > 131072) return null
    const stamp = `${stat.mtimeMs}:${stat.size}`
    const cached = manifests.get(filePath)
    if (cached?.stamp === stamp) return cached.value
    const raw = parseJsonText(fs.readFileSync(filePath, "utf8"))
    const parsed = Manifest.safeParse(raw)
    const value = parsed.success ? parsed.data : null
    if (manifests.size >= 128) manifests.clear()
    manifests.set(filePath, { stamp, value })
    return value
  } catch {
    return null
  }
}

function managedVersion(agentDirectory: string): string | null {
  try {
    const filePath = path.join(agentDirectory, "install", "current-version")
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size > 128) return null
    const version = fs.readFileSync(filePath, "utf8").split("\n", 1)[0]
    if (
      !version
      || version === "."
      || version === ".."
      || !/^[\w.+-]+$/u.test(version)
    )
      return null
    return version
  } catch {
    return null
  }
}

function identifyManagedLauncher(
  realPath: string,
  platform: NodeJS.Platform,
): PiInstallation | null {
  const expectedName = platform === "win32" ? "pi.cmd" : "pi"
  if (
    path.basename(realPath).toLowerCase() !== expectedName
    || path.basename(path.dirname(realPath)) !== "bin"
  )
    return null
  const agentDirectory = path.dirname(path.dirname(realPath))
  const version = managedVersion(agentDirectory)
  if (!version) return null
  const release = path.join(
    agentDirectory,
    "install",
    "releases",
    version,
    "node_modules",
  )
  for (const name of Manifest.shape.name.options) {
    const manifest = manifestAt(path.join(release, name, "package.json"))
    if (manifest?.version === version) return { path: realPath, version }
  }
  return null
}

function identify(
  candidate: string,
  platform: NodeJS.Platform,
): PiInstallation | null {
  try {
    const realPath = fs.realpathSync(candidate)
    if (!fs.statSync(realPath).isFile()) return null
    if (platform !== "win32") fs.accessSync(realPath, fs.constants.X_OK)
    const managed = identifyManagedLauncher(realPath, platform)
    if (managed) return managed
    let directory = path.dirname(realPath)
    for (let depth = 0; depth < 3; depth += 1) {
      const manifest = manifestAt(path.join(directory, "package.json"))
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
): Array<string> {
  if (platform !== "win32") return [path.join(directory, "pi")]
  const candidates = [
    path.join(directory, "pi.exe"),
    path.join(directory, "pi.cmd"),
  ]
  for (const name of Manifest.shape.name.options) {
    const root = path.join(directory, "node_modules", name)
    const manifest = manifestAt(path.join(root, "package.json"))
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
    candidatesIn(directory, platform),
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
    const installation = identify(candidate, platform)
    if (installation) found.set(installation.path, installation)
  }
  return [...found.values()]
}
