import { appendFileSync, readFileSync } from "node:fs"

export const GENERATED_RELEASE_BRANCH =
  "release-please--branches--main--components--maximal"
export const GENERATED_MANIFEST_BRANCH = "automation/updates-manifest"

const SHA = /^[0-9a-f]{40}$/u
const ZERO_SHA = /^0{40}$/u

export type ChangedPaths = ReadonlyArray<string> | "all"

type JsonObject = Record<string, unknown>

export interface DiffSpec {
  base: string
  head: string
  separator: ".." | "..."
}

export interface CiClassification {
  mode: "docs" | "full" | "paths"
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function at(value: unknown, ...keys: Array<string>): unknown {
  let current = value
  for (const key of keys) {
    if (!isObject(current)) return undefined
    current = current[key]
  }
  return current
}

function stringAt(value: unknown, ...keys: Array<string>): string | undefined {
  const result = at(value, ...keys)
  return typeof result === "string" ? result : undefined
}

function validSha(value: string | undefined): value is string {
  return value !== undefined && SHA.test(value)
}

/**
 * Return a bounded diff only for events whose before/after contract is clear.
 * Dispatch, schedule, merge queue, malformed, and newly-created refs classify
 * as full rather than risking a false negative.
 */
export function diffSpecForEvent(
  eventName: string,
  event: unknown,
  githubSha: string,
): DiffSpec | undefined {
  if (eventName === "pull_request") {
    const base = stringAt(event, "pull_request", "base", "sha")
    const head = stringAt(event, "pull_request", "head", "sha")
    // pull_request workflows may expose the synthetic merge commit as
    // GITHUB_SHA; the payload's immutable head SHA is the diff endpoint.
    if (!validSha(base) || !validSha(head)) return undefined
    return { base, head, separator: "..." }
  }

  if (eventName === "push") {
    const base = stringAt(event, "before")
    const head = stringAt(event, "after")
    if (
      !validSha(base)
      || !validSha(head)
      || ZERO_SHA.test(base)
      || head !== githubSha
    )
      return undefined
    return { base, head, separator: ".." }
  }

  return undefined
}

export function classifyCiChanges(changed: ChangedPaths): CiClassification {
  if (changed === "all" || changed.length === 0) return { mode: "full" }
  if (changed.every((path) => path.endsWith(".md"))) return { mode: "docs" }
  return { mode: "paths" }
}

function generatedFilesMatch(
  branch: string,
  changed: ReadonlyArray<string>,
): boolean {
  if (changed.length === 0) return false
  if (branch === GENERATED_RELEASE_BRANCH) {
    const allowed = new Set([
      ".release-please-manifest.json",
      "CHANGELOG.md",
      "package.json",
    ])
    return changed.every((path) => allowed.has(path))
  }
  if (branch === GENERATED_MANIFEST_BRANCH) {
    return (
      changed.includes("site/public/updates/manifest.json")
      && changed.every((path) => path.startsWith("site/public/updates/"))
    )
  }
  return false
}

/** True when a generated branch changed only the files its bot is allowed to. */
export function isTrustedGeneratedTree(options: {
  actor: string
  changed: ChangedPaths
  event: unknown
  eventName: string
  refName: string
  repository: string
}): boolean {
  const { actor, changed, event, eventName, refName, repository } = options
  if (changed === "all" || !generatedFilesMatch(refName, changed)) return false

  if (eventName === "workflow_dispatch") {
    return actor === "github-actions[bot]"
  }

  if (eventName === "pull_request") {
    return (
      stringAt(event, "pull_request", "user", "login")
        === "github-actions[bot]"
      && stringAt(event, "pull_request", "head", "ref") === refName
      && stringAt(event, "pull_request", "head", "repo", "full_name")
        === repository
    )
  }

  return false
}

function gitChangedPaths(spec: DiffSpec): Array<string> | undefined {
  const result = Bun.spawnSync({
    cmd: [
      "git",
      "diff",
      "--name-only",
      "--no-renames",
      "--diff-filter=ACDMRTUXB",
      "-z",
      `${spec.base}${spec.separator}${spec.head}`,
    ],
    stdout: "pipe",
    stderr: "inherit",
  })
  if (result.exitCode !== 0) return undefined
  return new TextDecoder()
    .decode(result.stdout)
    .split("\0")
    .filter((path) => path !== "")
}

function writeOutput(name: string, value: string): void {
  const output = process.env.GITHUB_OUTPUT
  if (output) appendFileSync(output, `${name}=${value}\n`)
  else console.log(`${name}=${value}`)
}

if (import.meta.main) {
  const eventPath = process.env.GITHUB_EVENT_PATH
  const eventName = process.env.GITHUB_EVENT_NAME ?? ""
  const githubSha = process.env.GITHUB_SHA ?? ""
  const event: unknown = eventPath ?
    JSON.parse(readFileSync(eventPath, "utf8"))
  : {}
  const refName =
    eventName === "pull_request" ?
      (stringAt(event, "pull_request", "head", "ref")
        ?? process.env.GITHUB_REF_NAME
        ?? "")
    : (process.env.GITHUB_REF_NAME ?? "")
  const diffSpec = diffSpecForEvent(eventName, event, githubSha)
  const changed = diffSpec ? (gitChangedPaths(diffSpec) ?? "all") : "all"
  const classification = classifyCiChanges(changed)

  // Dispatch remains full by policy. We inspect main...head only to recognize
  // the two bot-owned generated trees.
  let generatedChanged: ChangedPaths = changed
  if (
    eventName === "workflow_dispatch"
    && (refName === GENERATED_RELEASE_BRANCH
      || refName === GENERATED_MANIFEST_BRANCH)
    && validSha(githubSha)
  ) {
    generatedChanged =
      gitChangedPaths({ base: "origin/main", head: githubSha, separator: "..." })
      ?? "all"
  }

  const trustedGenerated = isTrustedGeneratedTree({
    actor: process.env.GITHUB_ACTOR ?? "",
    changed: generatedChanged,
    event,
    eventName,
    refName,
    repository: process.env.GITHUB_REPOSITORY ?? "",
  })

  writeOutput("mode", classification.mode)
  writeOutput("trusted_generated", String(trustedGenerated))
  writeOutput(
    "changed_count",
    changed === "all" ? "all" : String(changed.length),
  )
}
