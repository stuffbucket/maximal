import { createHash } from "node:crypto"
import {
  type Dirent,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs"
import { join, relative } from "node:path"

export function sidecarDigest(root: string, args: Array<string>): string {
  // The actual compiler arguments include target, version, SHA, branch and channel.
  const hash = createHash("sha256").update(JSON.stringify([Bun.version, args]))

  function visit(file: string, embedded = false): void {
    if (statSync(file).isDirectory()) {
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
    const bytes = readFileSync(file)
    hash.update(JSON.stringify([relative(root, file), bytes.length])).update(bytes)
  }

  visit(join(root, "src"))
  visit(join(root, "package.json"))
  visit(join(root, "bun.lock"))
  for (const source of packageSources(join(root, "packages")).sort()) visit(source)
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
 * What a change to the sidecar's workspace packages must rebuild it for: the
 * `src/`, `scripts/` and `package.json` of every `packages/plugin-*`,
 * `packages/figjam-*` and `connector-kit` workspace.
 *
 * `plugin-figjam` imports the bridge and the Figma plugin build, and the
 * plugin build embeds `src/legacy/code.js` and `ui.html` as text, so those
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
      // A package without a `scripts/` folder must not read as "changed".
      return [
        join(base, "src"),
        join(base, "scripts"),
        join(base, "package.json"),
      ].filter((candidate) => existsSync(candidate))
    })
}
