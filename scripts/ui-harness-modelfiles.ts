/**
 * The Modelfile folder for the UI harness and Storybook: seeds, and a mock of
 * `/settings/api/modelfiles` (GET with a `name` glob, PUT with `enabled`)
 * that keeps its own state and reports every change, as the real route does
 * with `modelfiles.changed`.
 *
 * Browser-safe, like ui-harness-api.ts: web-standard Request/Response only.
 */
import type {
  ModelfileEntry,
  ModelfilesListResponse,
} from "../src/lib/config/settings-types"

import { ModelfileUpdateRequest } from "../src/lib/config/settings-types"

/** One file as it reads when enabled; `disabled` puts it in `models/disabled/`. */
export interface ModelfileSeedFile {
  name: string
  text: string
  state: Exclude<ModelfileEntry["state"], "disabled">
  reason?: string
  warnings?: Array<string>
  policy?: ModelfileEntry["policy"]
  from?: string
  aliases?: Array<string>
  disabled?: boolean
}

export interface ModelfileSeed {
  folder: string
  files: Array<ModelfileSeedFile>
}

const FOLDER = "/Users/you/.local/share/maximal/models"

/** Every status a file can have, each policy, warnings, and one turned off. */
export const modelfilesMixedSeed: ModelfileSeed = {
  folder: FOLDER,
  files: [
    {
      name: "fast-review",
      text: 'FROM gpt-5.6-luna\nALIAS review\nALIAS gpt-5.6-luna-review\nPARAMETER reasoning_effort low\nPARAMETER on_unsupported drop\nSYSTEM """Review the diff. Be brief."""\n',
      state: "active",
      from: "gpt-5.6-luna",
      aliases: ["review", "gpt-5.6-luna-review"],
      policy: "drop",
    },
    {
      name: "deep-think",
      text: "FROM gpt-6.1-sol\nPARAMETER reasoning_effort high\nPARAMETER top_k 40\nREQUIRES 0.9.0\n",
      state: "active",
      from: "gpt-6.1-sol",
      policy: "warn",
      warnings: [
        "top_k is switched off on /v1/messages, /responses, /chat/completions",
        "REQUIRES is ignored for a Copilot model",
      ],
    },
    {
      name: "local-llama",
      text: "FROM /Users/you/.ollama/models/blobs/sha256-6a0746a1ec1a\n",
      state: "invalid",
      reason:
        'line 1: FROM "/Users/you/.ollama/models/blobs/sha256-6a0746a1ec1a" is a file path; FROM names a Copilot model id',
    },
    {
      name: "quick",
      text: "FROM gpt-5.6-luna\nPARAMETER on_unsupported error\n",
      state: "conflict",
      from: "gpt-5.6-luna",
      policy: "error",
      reason:
        '"quick" is also claimed by quick-chat.Modelfile; none of them is used until only one claims it',
    },
    {
      name: "retired-sonnet",
      text: "FROM claude-sonnet-4\nPARAMETER num_ctx 200000\n",
      state: "unavailable",
      from: "claude-sonnet-4",
      policy: "warn",
      reason: "FROM \"claude-sonnet-4\" isn't in the model catalog",
    },
    {
      name: "old-experiment",
      text: "FROM claude-haiku-5-5\nPARAMETER temperature 0.2\n",
      state: "active",
      from: "claude-haiku-5-5",
      policy: "warn",
      disabled: true,
    },
  ],
}

/** Two files named `quick-chat`, one in `models/` and one turned off in
 *  `models/disabled/`: each row opens its own file, and the disabled one
 *  can't be enabled until one is renamed or removed. */
export const modelfilesTwinsSeed: ModelfileSeed = {
  folder: FOLDER,
  files: [
    {
      name: "quick-chat",
      text: "FROM gpt-5.6-luna\nPARAMETER reasoning_effort low\n",
      state: "active",
      from: "gpt-5.6-luna",
      policy: "warn",
    },
    {
      name: "quick-chat",
      text: "FROM claude-haiku-5-5\nPARAMETER temperature 0.2\n",
      state: "active",
      from: "claude-haiku-5-5",
      policy: "warn",
      disabled: true,
    },
  ],
}

/** A first run: the folder exists and holds nothing. */
export const modelfilesEmptySeed: ModelfileSeed = { folder: FOLDER, files: [] }

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/u
const PATH = "/settings/api/modelfiles"

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })

const refusal = (message: string, status: number): Response =>
  json({ error: { message, type: "invalid_request_error" } }, status)

/** `*` and `?` glob over names, as the real route matches them. */
function globMatcher(glob: string): (name: string) => boolean {
  const source = glob
    .replaceAll(/[\\^$.+()[\]{}|]/gu, String.raw`\$&`)
    .replaceAll("*", ".*")
    .replaceAll("?", ".")
  const pattern = new RegExp(`^${source}$`, "u")
  return (name) => pattern.test(name)
}

export interface ModelfilesMock {
  /** Answers `/settings/api/modelfiles*`; null for any other path. */
  handle: (req: Request) => Promise<Response | null>
  /** The folder as GET shows it (what `modelfiles.changed` carries). */
  list: (glob?: string) => ModelfilesListResponse
  /** Called after every change a request makes. Returns an unsubscribe. */
  onChange: (listener: (list: ModelfilesListResponse) => void) => () => void
}

export function createModelfilesMock(seed: ModelfileSeed): ModelfilesMock {
  const files = structuredClone(seed.files)
  const listeners = new Set<(list: ModelfilesListResponse) => void>()

  const entryOf = (file: ModelfileSeedFile): ModelfileEntry => {
    const where = file.disabled ? `${seed.folder}/disabled` : seed.folder
    const base = {
      name: file.name,
      file: `${where}/${file.name}.Modelfile`,
      disabled: file.disabled === true,
      text: file.text,
      aliases: file.aliases ?? [],
      ...(file.from === undefined ? {} : { from: file.from }),
      ...(file.policy === undefined ? {} : { policy: file.policy }),
    }
    // A turned-off file is only parsed: it keeps a parse error, nothing else.
    if (file.disabled) {
      return {
        ...base,
        state: "disabled",
        ...(file.state === "invalid" && file.reason ? { reason: file.reason } : {}),
      }
    }
    return {
      ...base,
      state: file.state,
      ...(file.reason === undefined ? {} : { reason: file.reason }),
      ...(file.warnings ? { warnings: file.warnings } : {}),
    }
  }

  const byName = (a: ModelfileSeedFile, b: ModelfileSeedFile): number =>
    a.name.localeCompare(b.name)

  const list = (glob = "*"): ModelfilesListResponse => {
    const matches = globMatcher(glob)
    const shown = files.filter((file) => matches(file.name))
    return {
      folder: seed.folder,
      files: [
        ...shown.filter((file) => !file.disabled).sort(byName),
        ...shown.filter((file) => file.disabled).sort(byName),
      ].map(entryOf),
    }
  }

  const emit = (): void => {
    const next = list()
    for (const listener of listeners) listener(next)
  }

  async function handle(req: Request): Promise<Response | null> {
    const url = new URL(req.url)
    const path = url.pathname
    if (path === PATH && req.method === "GET") {
      return json(list(url.searchParams.get("name") ?? "*"))
    }
    if (!path.startsWith(`${PATH}/`)) return null
    if (req.method !== "PUT") return refusal("Method not allowed", 405)

    const name = decodeURIComponent(path.slice(PATH.length + 1))
    const body = ModelfileUpdateRequest.safeParse(
      await req.json().catch(() => undefined),
    )
    if (!body.success) {
      return refusal(body.error.issues.map((issue) => issue.message).join("; "), 400)
    }
    if (!NAME.test(name)) {
      return refusal(`"${name}" isn't a valid Modelfile name`, 400)
    }
    const named = files.filter((candidate) => candidate.name === name)
    if (named.length === 0) return refusal(`No Modelfile named "${name}".`, 404)
    const { enabled } = body.data
    // Like the real route: a file already where it's asked to be is left as
    // it is, and a move onto its twin in the other folder is refused.
    const moving = named.find((candidate) => (candidate.disabled === true) === enabled)
    if (moving && named.length > 1) {
      const there = entryOf({ ...moving, disabled: !enabled })
      return refusal(
        `"${name}" can't be ${enabled ? "enabled" : "disabled"}: ${there.file} is already there. Rename or remove one of them.`,
        409,
      )
    }
    const file = moving ?? named[0]
    const before = JSON.stringify(list())
    file.disabled = !enabled
    // Like the real route: an event only when the folder actually changed.
    if (JSON.stringify(list()) !== before) emit()
    return json(entryOf(file))
  }

  return {
    handle,
    list,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
