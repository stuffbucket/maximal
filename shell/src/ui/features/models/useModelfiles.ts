import { useCallback, useEffect, useRef, useState } from "react";

import { apiCall, subscribeModelfileEvents } from "../../../proxy/client";
import { type Problem, describeProblem, withRetry } from "../../problems";
import type {
  ModelfileEntry,
  ModelfilesListResponse,
} from "../../../../../src/lib/config/settings-types";

import { toggleRefusal, withEntry } from "./modelfiles-state";

/**
 * The Modelfile folder over `GET /settings/api/modelfiles`, kept live. The
 * server pushes the whole folder as `modelfiles.changed` whenever a file is
 * added, changed, moved or removed, or a status changes with the model
 * catalog, so the hook takes that frame as it comes and refetches only on a
 * (re)connect of the stream and when the Models section is shown again.
 *
 * Turning a file off or on is a PUT with `enabled`; while it runs the file's
 * name is in `pending`, and a refusal (any non-2xx; Maximal's own message is
 * shown) stays in `failures` under that name until the next try.
 */
interface UseModelfiles {
  list: ModelfilesListResponse | null;
  isLoading: boolean;
  /** The folder failed to load after automatic retries. */
  problem: Problem | null;
  pending: ReadonlySet<string>;
  failures: ReadonlyMap<string, Problem>;
  reload: () => Promise<void>;
  setEnabled: (entry: ModelfileEntry, enabled: boolean) => Promise<void>;
}

export function useModelfiles(): UseModelfiles {
  const [list, setList] = useState<ModelfilesListResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<ReadonlyMap<string, Problem>>(new Map());
  // A GET that started before a newer frame arrived must not overwrite it.
  const latest = useRef(0);

  const accept = useCallback((next: ModelfilesListResponse) => {
    latest.current += 1;
    setList(next);
    setProblem(null);
    setIsLoading(false);
  }, []);

  const reload = useCallback(async () => {
    const ticket = ++latest.current;
    const result = await withRetry(() =>
      apiCall({ kind: "modelfiles-list", method: "GET", path: "/settings/api/modelfiles" }),
    );
    if (ticket !== latest.current) return;
    if (result.ok) accept(result.data);
    else {
      setProblem(describeProblem(result, { subject: "your Modelfiles" }));
      setIsLoading(false);
    }
  }, [accept]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // main.ts dispatches this when Settings navigates back to Models.
  useEffect(() => {
    const onRefresh = (): void => void reload();
    window.addEventListener("maximal:models-refresh", onRefresh);
    return () => window.removeEventListener("maximal:models-refresh", onRefresh);
  }, [reload]);

  useEffect(() => {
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
  }, [accept, reload]);

  const setEnabled = useCallback(async (entry: ModelfileEntry, enabled: boolean) => {
    const { name } = entry;
    setPending((prev) => new Set(prev).add(name));
    setFailures((prev) => {
      if (!prev.has(name)) return prev;
      const next = new Map(prev);
      next.delete(name);
      return next;
    });
    // Moving a file in or out of models/disabled/ is idempotent, so a
    // transient failure is safe to send again.
    const result = await withRetry(() =>
      apiCall({
        kind: "modelfiles-update",
        method: "PUT",
        path: `/settings/api/modelfiles/${encodeURIComponent(name)}`,
        body: { enabled },
      }),
    );
    if (result.ok) {
      setList((prev) => (prev ? withEntry(prev, entry.file, result.data) : prev));
    } else {
      const refusal = toggleRefusal(result, name, enabled);
      const problem: Problem =
        refusal ? { ...refusal, remedy: "none" } : describeProblem(result, { subject: name, doing: "save" });
      setFailures((prev) => new Map(prev).set(name, problem));
    }
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
  }, []);

  return { list, isLoading, problem, pending, failures, reload, setEnabled };
}
