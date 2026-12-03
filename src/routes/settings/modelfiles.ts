/**
 * /settings/api/modelfiles — the Modelfile folder (docs/modelfiles.md).
 *
 * - `GET /?name=<glob>`: every Modelfile whose name matches (default `*`),
 *   enabled ones with their status, then disabled ones, plus the folder.
 * - `PUT /:name` with `{ text?, enabled? }`: `text` creates or overwrites
 *   the file, which must parse (400 naming the line, nothing written);
 *   `enabled` moves it in or out of `models/disabled/` (404 when missing).
 *   Never replaces another file: 409 for a name that differs from an
 *   existing one only in case, or a move onto a file already there.
 *   Replies with the file's new entry.
 *
 * Auth-gated by the parent `/settings/api` middleware. Changes are also
 * published as `modelfiles.changed` on `/settings/api/events`.
 */

import { Hono } from "hono"

import {
  ModelfileEntry,
  ModelfilesListResponse,
  ModelfileUpdateRequest,
} from "~/lib/config/settings-types"
import { listModelfiles, updateModelfile } from "~/lib/models/modelfile-api"

import { respondValidated } from "./respond-validated"

export const modelfilesRoutes = new Hono()

modelfilesRoutes.get("/", (c) =>
  respondValidated(
    c,
    { schema: ModelfilesListResponse, label: "Modelfiles" },
    listModelfiles(c.req.query("name") ?? "*"),
  ),
)

modelfilesRoutes.put("/:name", async (c) => {
  const body = ModelfileUpdateRequest.safeParse(
    await c.req.json().catch(() => undefined),
  )
  if (!body.success) {
    return c.json(
      {
        error: {
          message: body.error.issues.map((issue) => issue.message).join("; "),
          type: "invalid_request_error",
        },
      },
      400,
    )
  }
  const result = updateModelfile(c.req.param("name"), body.data)
  if (!result.ok) {
    return c.json(
      { error: { message: result.message, type: "invalid_request_error" } },
      result.status,
    )
  }
  return respondValidated(
    c,
    { schema: ModelfileEntry, label: "Modelfile" },
    result.entry,
  )
})
