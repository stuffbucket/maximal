import { createHash } from "node:crypto"
import {
  type Dirent,
  readdirSync,
  readFileSync,
} from "node:fs"
import { join, relative } from "node:path"

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code
}

export function sidecarDigest(root: string, args: Array<string>): string {
  // The actual compiler arguments include target, version, SHA, branch and channel.
  const hash = createHash("sha256").update(JSON.stringify([Bun.version, args]))

  // Read first and let the error say what the path is: there is no separate
  // check to race with. A directory reads as EISDIR; an optional input that is
  // absent reads as ENOENT.
  function visit(file: string, embedded = false, optional = false): void {
    let bytes: Buffer
    try {
      bytes = readFileSync(file)
    }
    catch (error) {
      if (hasCode(error, "EISDIR")) {
        for (const name of readdirSync(file).sort()) {
          // gen-ui-embed includes every file, even hidden assets.
          if (
            !embedded
            && (name.startsWith(".") || name === "node_modules" || name === "dist")
          ) continue
          visit(join(file, name), embedded)
        }
        return
      }
      if (optional && hasCode(error, "ENOENT")) return
      throw error
    }
    hash.update(JSON.stringify([relative(root, file), bytes.length])).update(bytes)
  }

  visit(join(root, "src"))
  visit(join(root, "package.json"))
  visit(join(root, "bun.lock"))
  for (const source of packageSources(join(root, "packages")).sort())
    visit(source, false, true)
  visit(join(root, "shell/dist/ui"), true)
  return hash.digest("hex")
}

/** Workspace packages compiled into the sidecar besides `src/`. */
function isSidecarPackage(name: string): boolean {
  return (
    name.startsWith("plugin-")
    || name.startsWith("figjam-")
    || name === "connector-kit"
  )
}

/**
 * Where a change to the sidecar's workspace packages must rebuild it: the
 * `src/`, `scripts/` and `package.json` of every `packages/plugin-*`,
 * `packages/figjam-*` and `connector-kit` workspace.
 *
 * `plugin-figjam` imports the bridge and the Figma plugin build, and the
 * plugin build embeds the sandbox and panel sources as text, so those
 * packages (and `figjam-plugin/scripts/build.ts`) are part of the binary even
 * though nothing under `src/` of the root imports them directly.
 */
export function packageSources(packagesDir: string): Array<string> {
  let entries: Array<Dirent>
  try {
    entries = readdirSync(packagesDir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries
    .filter((entry) => entry.isDirectory() && isSidecarPackage(entry.name))
    .flatMap((entry) => {
      const base = join(packagesDir, entry.name)
      // Not every package has each of these; the digest skips the missing ones
      // when it reads them, so a package without `scripts/` never reads as
      // "changed".
      return [join(base, "src"), join(base, "scripts"), join(base, "package.json")]
    })
}
