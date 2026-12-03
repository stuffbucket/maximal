import type {
  ModelfileEntry,
  ModelfilesListResponse,
} from "../../../../../src/lib/config/settings-types";

import { t } from "../../../i18n";
import { humanize } from "../api-clients/humanize";

/** The dot beside a file's status word, by the status token it reads in. */
export type ModelfileTone = "ready" | "warning" | "error" | "off";

const TONE: Record<ModelfileEntry["state"], ModelfileTone> = {
  active: "ready",
  unavailable: "warning",
  invalid: "error",
  conflict: "error",
  disabled: "off",
};

export function modelfileTone(state: ModelfileEntry["state"]): ModelfileTone {
  return TONE[state];
}

/**
 * The folder with `entry` (a PUT's reply) in place of the file it was before
 * the change (`previousFile`): a move in or out of `models/disabled/` changes
 * the path. When a `modelfiles.changed` frame got there first, the entry is
 * already at its new path and is replaced there. Anything else is left as it
 * is, for the next frame or GET to settle.
 */
export function withEntry(
  list: ModelfilesListResponse,
  previousFile: string,
  entry: ModelfileEntry,
): ModelfilesListResponse {
  let index = list.files.findIndex((file) => file.file === entry.file);
  if (index === -1) index = list.files.findIndex((file) => file.file === previousFile);
  if (index === -1) return list;
  const files = list.files.slice();
  files[index] = entry;
  return { ...list, files };
}

/**
 * Why Enable or Disable didn't happen, when Maximal answered and said why
 * (a 400, 404 or 409 from the route, or a server error): its own message is
 * the detail, since nothing changed and the row's button is the way to try
 * again. Null when Maximal didn't answer or asked for its key, which the
 * shared problem wording covers (restart, connect this browser).
 */
export function toggleRefusal(
  failure: { status: number; error: string },
  name: string,
  enabled: boolean,
): { title: string; detail: string; technical: string } | null {
  if (failure.status === 0 || failure.status === 401 || failure.status === 403) return null;
  const message = humanize(failure.error);
  return {
    title: t(enabled ? "modelfiles-enable-failed" : "modelfiles-disable-failed", { name }),
    detail: message,
    technical: `HTTP ${failure.status}: ${message}`,
  };
}
