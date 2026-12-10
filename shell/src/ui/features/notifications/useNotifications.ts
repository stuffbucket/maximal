import { useCallback, useEffect, useRef, useState } from "react";

import { isNativeShell } from "../../../proxy/browser-auth";
import { apiCall } from "../../../proxy/client";
import {
  type NotificationPermission,
  checkNoticesNow,
  getNotificationPermission,
  onNotificationPermissionChange,
  openNotificationSettings,
  requestNotificationPermission,
} from "../../../tauri/shell";
import { type Problem, describeProblem, withRetry } from "../../problems";
import { TEST_RESULT_MS, type TestState } from "./notifications-view";
import type {
  NotificationSettings,
  NotificationTestResult,
} from "../../../../../src/lib/config/settings-types";

/** How long one wait for the test's result may take on the server. */
const TEST_WAIT_MS = 10_000;

interface UseNotifications {
  settings: NotificationSettings | null;
  /** The OS permission; null outside the app. */
  permission: NotificationPermission | null;
  inApp: boolean;
  problem: Problem | null;
  saving: boolean;
  test: TestState;
  reload: () => void;
  setEnabled: (enabled: boolean) => Promise<void>;
  sendTest: () => Promise<void>;
  allow: () => Promise<void>;
  openSettings: () => Promise<void>;
}

function failedTest(reason: string): NotificationTestResult {
  return { id: null, status: "failed", reason };
}

function done(result: NotificationTestResult): TestState {
  return { phase: "done", result, until: Date.now() + TEST_RESULT_MS };
}

/**
 * Settings → Appearance → Notifications: the switch (`/settings/api/
 * notifications`), the OS permission (from the shell), and the test, which
 * the sidecar queues for the shell like any notice and whose outcome the
 * shell reports back.
 */
export function useNotifications(): UseNotifications {
  const inApp = isNativeShell();
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | null>(
    null,
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<TestState>({ phase: "idle" });

  const readPermission = useCallback(async () => {
    if (inApp) setPermission(await getNotificationPermission());
  }, [inApp]);

  const load = useCallback(async () => {
    const result = await withRetry(() =>
      apiCall({
        kind: "notifications-get",
        method: "GET",
        path: "/settings/api/notifications",
      }),
    );
    if (result.ok) {
      setSettings(result.data);
      setProblem(null);
    } else {
      setProblem(describeProblem(result, { subject: "Notifications" }));
    }
    await readPermission();
  }, [readPermission]);

  useEffect(() => {
    let disposed = false;
    let unlisten = (): void => undefined;
    // Subscribe before the initial read: a permission request can finish while
    // this island is mounting, and its event must not fall into that gap.
    void onNotificationPermissionChange(() => void readPermission()).then(
      (stop) => {
        if (disposed) stop();
        else {
          unlisten = stop;
          void load();
        }
      },
    );
    // The switch may have changed elsewhere (another window, the API) and
    // the permission in the OS's settings: read both again on return.
    const onFocus = (): void => void load();
    const onVisible = (): void => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      unlisten();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, readPermission]);

  // A test's result describes the permission it ran under: when that
  // changes (allowed or blocked in the OS's settings, or "Allow"), the
  // old result goes at once.
  const permissionState = permission?.state ?? null;
  const shownFor = useRef(permissionState);
  useEffect(() => {
    if (shownFor.current === permissionState) return;
    shownFor.current = permissionState;
    setTest((current) => (current.phase === "done" ? { phase: "idle" } : current));
  }, [permissionState]);

  // The button shows the result until `until`, then reads "Send test
  // notification" again.
  useEffect(() => {
    if (test.phase !== "done") return;
    const timer = window.setTimeout(
      () => setTest({ phase: "idle" }),
      Math.max(0, test.until - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [test]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    setSaving(true);
    setTest({ phase: "idle" });
    const result = await apiCall({
      kind: "notifications-update",
      method: "PUT",
      path: "/settings/api/notifications",
      body: { enabled },
    });
    setSaving(false);
    if (result.ok) {
      setSettings(result.data);
      setProblem(null);
    } else {
      setProblem(
        describeProblem(result, { subject: "Notifications", doing: "save" }),
      );
    }
  }, []);

  const sendTest = useCallback(async () => {
    setTest({ phase: "sending" });
    const started = await apiCall({
      kind: "notifications-test",
      method: "POST",
      path: "/settings/api/notifications/test",
    });
    if (!started.ok) {
      setTest(done(failedTest(started.error)));
      return;
    }
    let result = started.data;
    // The shell takes notices on a 5 s poll; ask it to take this one now.
    if (result.status === "pending") void checkNoticesNow();
    for (let round = 0; round < 3 && result.status === "pending"; round++) {
      const id = result.id ?? "";
      const next = await apiCall(
        {
          kind: "notifications-test-result",
          method: "GET",
          path: `/settings/api/notifications/test/${encodeURIComponent(id)}?wait=${TEST_WAIT_MS}`,
        },
        { signal: AbortSignal.timeout(TEST_WAIT_MS + 5_000) },
      );
      if (!next.ok) {
        result = failedTest(next.error);
        break;
      }
      result = next.data;
    }
    setTest(done(result));
    // The test went by the saved switch and permission; show those, not
    // what this page last read, so the two can't disagree.
    await load();
  }, [load]);

  const allow = useCallback(async () => {
    const next = await requestNotificationPermission();
    if (next) setPermission(next);
  }, []);

  const openSettings = useCallback(async () => {
    await openNotificationSettings();
  }, []);

  return {
    settings,
    permission,
    inApp,
    problem,
    saving,
    test,
    reload: () => void load(),
    setEnabled,
    sendTest,
    allow,
    openSettings,
  };
}
