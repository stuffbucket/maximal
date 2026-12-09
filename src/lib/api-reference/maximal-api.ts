/**
 * `maximal_api`: how a harness finds its way around Maximal's REST API. It
 * describes sections of the API (base URL, how to authenticate, each
 * endpoint and its JSON Schemas) and leaves the calls to the harness's own
 * HTTP tools. The schemas are generated from the zod schemas the routes
 * validate against, so the description can't drift from the code.
 */

import { z } from "zod"

import {
  ApiErrorBody,
  ModelfileEntry,
  ModelfilesListResponse,
  ModelfileUpdateRequest,
} from "~/lib/config/settings-types"
import { currentProxyPort } from "~/lib/start/proxy-port"

interface Endpoint {
  method: "GET" | "PUT"
  path: string
  summary: string
  query?: Record<string, string>
  body?: z.ZodType
  response: z.ZodType
  errors?: Record<string, string>
}

interface Section {
  name: string
  summary: string
  docs: string
  endpoints: Array<Endpoint>
}

const SECTIONS: ReadonlyArray<Section> = [
  {
    name: "modelfiles",
    summary:
      "Modelfiles: named model setups (FROM, ALIAS, parameters, SYSTEM) in Ollama's format, written by hand in Maximal's models folder. Read them with their status, and disable or enable them.",
    docs: "docs/modelfiles.md in the Maximal repository",
    endpoints: [
      {
        method: "GET",
        path: "/settings/api/modelfiles",
        summary:
          "Every Modelfile whose name matches, enabled ones with their status (active, invalid, conflict, unavailable), then disabled ones.",
        query: { name: "A glob over names (* and ?); default *." },
        response: ModelfilesListResponse,
      },
      {
        method: "PUT",
        path: "/settings/api/modelfiles/{name}",
        summary:
          "enabled: false moves the file into models/disabled/, and true moves it back; already there is a no-op. Never writes or replaces a file. Replies with the file's new entry.",
        body: ModelfileUpdateRequest,
        response: ModelfileEntry,
        errors: {
          "400":
            "The name isn't a valid Modelfile name, or the body isn't exactly { enabled: boolean }.",
          "404": "There is no file with exactly that name.",
          "409":
            "The move would replace a file: one of the same name, ignoring case, is already in the other folder (or appeared there during the move), or models/disabled exists and isn't a folder. Nothing was changed.",
        },
      },
    ],
  },
]

function schemaOf(schema: z.ZodType): unknown {
  return z.toJSONSchema(schema, { unrepresentable: "any" })
}

function overview(): Record<string, unknown> {
  return {
    baseUrl: `http://127.0.0.1:${currentProxyPort()}`,
    authentication:
      "When Maximal enforces API keys, send the same key the client uses for model requests, as `x-api-key: <key>` or `Authorization: Bearer <key>`. Requests carrying a browser Origin from another site are refused.",
    errors: schemaOf(ApiErrorBody),
  }
}

/** The overview and the list of sections, with what to call next. */
function sectionList(): Record<string, unknown> {
  return {
    ...overview(),
    sections: SECTIONS.map(({ name, summary }) => ({ name, summary })),
    next: "Call maximal_api again with { section: <name> } for its endpoints and schemas.",
  }
}

/** The tool's answer: the list of sections, or one section in full. An
 *  unknown section answers the list, saying the name wasn't found, so the
 *  agent can pick again. */
export function maximalApiReference(section?: string): string {
  if (!section) return JSON.stringify(sectionList(), null, 2)
  const found = SECTIONS.find((candidate) => candidate.name === section)
  if (!found) {
    return JSON.stringify(
      { error: `No section "${section}".`, ...sectionList() },
      null,
      2,
    )
  }
  return JSON.stringify(
    {
      ...overview(),
      section: found.name,
      summary: found.summary,
      docs: found.docs,
      endpoints: found.endpoints.map((endpoint) => ({
        method: endpoint.method,
        path: endpoint.path,
        summary: endpoint.summary,
        ...(endpoint.query ? { query: endpoint.query } : {}),
        ...(endpoint.body ? { body: schemaOf(endpoint.body) } : {}),
        response: schemaOf(endpoint.response),
        ...(endpoint.errors ? { errors: endpoint.errors } : {}),
      })),
    },
    null,
    2,
  )
}

/** The MCP endpoint id of Maximal's own tools (`/mcp/maximal`), which no
 *  connector can take. */
export const MAXIMAL_MCP_ID = "maximal"

/** The tools Maximal serves itself, on `/mcp/maximal` and first on the
 *  aggregate `/mcp`. */
export function maximalOwnTools(): Array<typeof MAXIMAL_API_TOOL> {
  return [MAXIMAL_API_TOOL]
}

/** The tool, as `tools/list` shows it on the aggregate `maximal` server. */
export const MAXIMAL_API_TOOL = {
  name: "maximal_api",
  description:
    "Describes Maximal's REST API so you can call it with your own HTTP tool: the base URL, how to authenticate, and each section's endpoints with JSON Schemas. Call it with no arguments for the list of sections (such as modelfiles), then with { section } for one section.",
  inputSchema: {
    type: "object" as const,
    properties: {
      section: {
        type: "string",
        description: "A section name from the list; omit it for the list.",
      },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
}
