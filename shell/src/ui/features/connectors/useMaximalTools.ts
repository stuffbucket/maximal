import { useCallback, useEffect, useState } from "react";

import {
  type MaximalToolsPermission,
  type MaximalToolsView,
  getMaximalTools,
  updateMaximalTools,
} from "../../../proxy/client";
import { type Problem, describeProblem, withRetry } from "../../problems";

import type { ConnectorMutationResult } from "./useConnectors";

const SUBJECT = "Maximal's own tools";

interface UseMaximalTools {
  /** Null until the first load (and while Maximal's plugins aren't running). */
  view: MaximalToolsView | null;
  problem: Problem | null;
  reload: () => Promise<void>;
  update: (access: Record<string, MaximalToolsPermission>) => Promise<ConnectorMutationResult>;
}

/**
 * The App Permissions row of Maximal's own MCP tools over
 * `/settings/api/maximal-tools`. Refetches whenever `version` moves (the
 * connectors list bumps it on every server nudge).
 */
export function useMaximalTools(version: number): UseMaximalTools {
  const [view, setView] = useState<MaximalToolsView | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  const reload = useCallback(async () => {
    const result = await withRetry(() => getMaximalTools());
    if (result.ok) {
      setView(result.data);
      setProblem(null);
    } else {
      setProblem(describeProblem(result, { subject: SUBJECT }));
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload, version]);

  const update = useCallback<UseMaximalTools["update"]>(async (access) => {
    const result = await updateMaximalTools({ access });
    if (!result.ok) {
      return { ok: false, problem: describeProblem(result, { subject: SUBJECT, doing: "save" }) };
    }
    setView(result.data);
    return { ok: true };
  }, []);

  return { view, problem, reload, update };
}
