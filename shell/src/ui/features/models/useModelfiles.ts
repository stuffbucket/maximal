import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { apiCall, subscribeModelfileEvents } from "../../../proxy/client";
import { type Problem, describeProblem, withRetry } from "../../problems";
import type {
  ModelfileEntry,
  ModelfilesListResponse,
} from "../../../../../src/lib/config/settings-types";

import {
  type ModelfilesState,
  createListOrder,
  loadModelfiles,
  toggleModelfile,
} from "./modelfiles-state";
import { modelsShown, subscribeModelsShown } from "./models-shown";

/**
 * The Modelfile folder over `GET /settings/api/modelfiles`, kept live. The
 * server pushes the whole folder as `modelfiles.changed` whenever a file is
 * added, changed, moved or removed, or a status changes with the model
 * catalog, so the hook takes that frame as it comes and refetches only on a
 * (re)connect of the stream and when the Models section is shown again. The
 * stream is open only while Settings shows the Models tab (`models-shown.ts`):
 * leaving the tab closes it, and coming back refetches and reopens it.
 *
 * Turning a file off or on is a PUT with `enabled` (addressed by name);
 * while it runs the file's path is in `pending`, and a refusal (any non-2xx;
 * Maximal's own message is shown) stays in `failures` under that path until
 * the next try. Keyed by path, not name: two files can share a name, one in
 * `models/` and one in `models/disabled/`. `setEnabled` resolves to the
 * file's path after the change (null when it was refused), so an open dialog
 * can follow it through the move. The steps are the pure ones in
 * modelfiles-state.ts (`toggleModelfile`, `loadModelfiles`), tested there.
 */
interface UseModelfiles {
  list: ModelfilesListResponse | null;
  isLoading: boolean;
  /** The folder failed to load after automatic retries. */
  problem: Problem | null;
  pending: ReadonlySet<string>;
  failures: ReadonlyMap<string, Problem>;
  reload: () => Promise<void>;
  setEnabled: (entry: ModelfileEntry, enabled: boolean) => Promise<string | null>;
}

export function useModelfiles(): UseModelfiles {
  const [state, setState] = useState<ModelfilesState<Problem>>(() => ({
    list: null,
    pending: new Set(),
    failures: new Map(),
  }));
  const [isLoading, setIsLoading] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  // A GET that started before a newer frame or a saved switch must not
  // overwrite it.
  const [order] = useState(createListOrder);

  const accept = useCallback(
    (next: ModelfilesListResponse) => {
      order.supersede();
      setState((prev) => ({ ...prev, list: next }));
      setProblem(null);
      setIsLoading(false);
    },
    [order],
  );

  const reload = useCallback(async () => {
    const result = await loadModelfiles(order, () =>
      withRetry(() => apiCall({ kind: "modelfiles-list", method: "GET", path: "/settings/api/modelfiles" })),
    );
    if (result === null) return;
    if (result.ok) accept(result.data);
    else {
      setProblem(describeProblem(result, { subject: "your Modelfiles" }));
      setIsLoading(false);
    }
  }, [accept, order]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // main.ts dispatches this when Settings navigates back to Models.
  useEffect(() => {
    const onRefresh = (): void => void reload();
    window.addEventListener("maximal:models-refresh", onRefresh);
    return () => window.removeEventListener("maximal:models-refresh", onRefresh);
  }, [reload]);

  const shown = useSyncExternalStore(subscribeModelsShown, modelsShown);
  useEffect(() => {
    if (!shown) return;
    let closed = false;
    let close: (() => void) | undefined;
    void subscribeModelfileEvents({
      onChanged: accept,
      onOpen: () => void reload(),
    }).then((subscription) => {
      if (closed) subscription.close();
      else close = subscription.close;
    });
    return () => {
      closed = true;
      close?.();
    };
  }, [accept, order, reload, shown]);

  const setEnabled = useCallback(
    (entry: ModelfileEntry, enabled: boolean) =>
      toggleModelfile<Problem>(
        {
          order,
          // Moving a file in or out of models/disabled/ is idempotent, so a
          // transient failure is safe to send again.
          put: (name, on) =>
            withRetry(() =>
              apiCall({
                kind: "modelfiles-update",
                method: "PUT",
                path: `/settings/api/modelfiles/${encodeURIComponent(name)}`,
                body: { enabled: on },
              }),
            ),
          update: setState,
          describe: (failure, name) => describeProblem(failure, { subject: name, doing: "save" }),
        },
        entry,
        enabled,
      ),
    [order],
  );

  const { list, pending, failures } = state;
  return { list, isLoading, problem, pending, failures, reload, setEnabled };
}
