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

/** The status dot, in the Connectors list's classes: off is the bare muted dot. */
export function modelfileDotClass(state: ModelfileEntry["state"]): string {
  const tone = modelfileTone(state);
  return tone === "off" ? "connector-dot" : `connector-dot connector-dot--${tone}`;
}

const STATE_KEY: Record<ModelfileEntry["state"], string> = {
  active: "modelfiles-state-active",
  invalid: "modelfiles-state-invalid",
  conflict: "modelfiles-state-conflict",
  unavailable: "modelfiles-state-unavailable",
  disabled: "modelfiles-state-disabled",
};

export function modelfileStateLabel(state: ModelfileEntry["state"]): string {
  return t(STATE_KEY[state]);
}

export const POLICY_KEY: Record<NonNullable<ModelfileEntry["policy"]>, string> = {
  drop: "modelfiles-policy-drop",
  warn: "modelfiles-policy-warn",
  error: "modelfiles-policy-error",
};

/** The settings switched off for an active file's model; only an active file
 *  is applied, so only its warnings say anything. */
export function modelfileWarnings(entry: ModelfileEntry): ReadonlyArray<string> {
  return entry.state === "active" ? (entry.warnings ?? []) : [];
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

/**
 * The open file: its path, and its name to fall back on. Two files can share
 * a name (`models/foo.Modelfile` and `models/disabled/foo.Modelfile`), so the
 * path says which; the name keeps the dialog on a file that moved before its
 * new path was known (a `modelfiles.changed` frame ahead of the PUT's reply).
 */
export interface ModelfileSelection {
  name: string;
  file: string;
}

/** The entry `selection` points at in `files`: the same path, else the same
 *  name; null when neither is there any more. */
export function selectedModelfile(
  files: ReadonlyArray<ModelfileEntry>,
  selection: ModelfileSelection | null,
): ModelfileEntry | null {
  if (selection === null) return null;
  return (
    files.find((entry) => entry.file === selection.file) ??
    files.find((entry) => entry.name === selection.name) ??
    null
  );
}

/** A call's outcome as `apiCall` reports it (`ApiResult` in proxy/client.ts,
 *  which reaches webview globals the root program's types don't have). */
export type ModelfilesCallResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; authRequired?: boolean };

export type ModelfilesCallFailure = Extract<ModelfilesCallResult<unknown>, { ok: false }>;

/** A refusal Maximal explained (`toggleRefusal`), as the dialog shows it. */
export type ToggleRefusalProblem = NonNullable<ReturnType<typeof toggleRefusal>> & { remedy: "none" };

/**
 * The folder and the switches turned in it. `pending` and `failures` are by
 * path. `F` is the shared problem wording a failure falls back to (the
 * shell's `Problem`).
 */
export interface ModelfilesState<F> {
  list: ModelfilesListResponse | null;
  pending: ReadonlySet<string>;
  failures: ReadonlyMap<string, ToggleRefusalProblem | F>;
}

/** The switch for the file at `file` was turned: it's pending, and its last
 *  failure is cleared. */
export function toggleStarted<F>(state: ModelfilesState<F>, file: string): ModelfilesState<F> {
  const pending = new Set(state.pending).add(file);
  if (!state.failures.has(file)) return { ...state, pending };
  const failures = new Map(state.failures);
  failures.delete(file);
  return { ...state, pending, failures };
}

/**
 * The PUT for `entry` answered. Success puts the reply in place of the file
 * at its old path (`withEntry`). A refusal Maximal explained is recorded under
 * the file's path with its own message ("Couldn't enable x"); no answer or no
 * key falls back to `describe`, the shared problem wording. The list is left
 * as it is when nothing moved.
 */
export function toggleSettled<F>(
  state: ModelfilesState<F>,
  toggle: { entry: ModelfileEntry; enabled: boolean; result: ModelfilesCallResult<ModelfileEntry> },
  describe: (failure: ModelfilesCallFailure, name: string) => F,
): ModelfilesState<F> {
  const { entry, enabled, result } = toggle;
  const pending = new Set(state.pending);
  pending.delete(entry.file);
  if (result.ok) {
    return {
      ...state,
      list: state.list ? withEntry(state.list, entry.file, result.data) : state.list,
      pending,
    };
  }
  const refusal = toggleRefusal(result, entry.name, enabled);
  const problem: ToggleRefusalProblem | F =
    refusal ? { ...refusal, remedy: "none" } : describe(result, entry.name);
  return { ...state, pending, failures: new Map(state.failures).set(entry.file, problem) };
}

/**
 * Orders the folder's sources. Each GET takes a ticket; its answer counts only
 * when nothing newer arrived while it ran: a later GET, a `modelfiles.changed`
 * frame, or a saved switch (whose reply is newer than anything the GET read).
 */
export interface ListOrder {
  /** A GET starts: its ticket. */
  begin: () => number;
  /** The GET holding `ticket` answered: whether its answer is still the newest. */
  finish: (ticket: number) => boolean;
  /** A newer folder arrived: any GET under way is stale. */
  supersede: () => void;
  /** A GET is under way. */
  loading: () => boolean;
}

export function createListOrder(): ListOrder {
  let latest = 0;
  let running = 0;
  return {
    begin: () => {
      running += 1;
      latest += 1;
      return latest;
    },
    finish: (ticket) => {
      running -= 1;
      return ticket === latest;
    },
    supersede: () => {
      latest += 1;
    },
    loading: () => running > 0,
  };
}

/** Runs a GET of the folder in `order`: its result, or null when something
 *  newer arrived while it ran. */
export async function loadModelfiles<T>(
  order: ListOrder,
  get: () => Promise<ModelfilesCallResult<T>>,
): Promise<ModelfilesCallResult<T> | null> {
  const ticket = order.begin();
  let result: ModelfilesCallResult<T>;
  try {
    result = await get();
  } catch (error) {
    order.finish(ticket);
    throw error;
  }
  return order.finish(ticket) ? result : null;
}

/**
 * Turns `entry`'s switch: `put` sends the PUT (by name), `update` applies
 * each step to the state. A saved switch supersedes any GET under way, which
 * read the folder before the move. Resolves to the file's path after the
 * change, or null when it was refused.
 */
export async function toggleModelfile<F>(
  io: {
    order: ListOrder;
    put: (name: string, enabled: boolean) => Promise<ModelfilesCallResult<ModelfileEntry>>;
    update: (step: (state: ModelfilesState<F>) => ModelfilesState<F>) => void;
    describe: (failure: ModelfilesCallFailure, name: string) => F;
  },
  entry: ModelfileEntry,
  enabled: boolean,
): Promise<string | null> {
  io.update((state) => toggleStarted(state, entry.file));
  const result = await io.put(entry.name, enabled);
  if (result.ok) io.order.supersede();
  io.update((state) => toggleSettled(state, { entry, enabled, result }, io.describe));
  return result.ok ? result.data.file : null;
}
