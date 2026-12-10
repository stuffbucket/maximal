import { t } from "../../../i18n";
import { Button } from "../../components/Button";
import { ProblemCallout } from "../../components/ProblemCallout";
import { Switch } from "../../components/Switch";
import { useLocale } from "../budget/hooks";

import { type TestState, useNotifications } from "./useNotifications";
import type { NotificationPermission } from "../../../tauri/shell";

interface PermissionLineProps {
  inApp: boolean;
  permission: NotificationPermission | null;
  onAllow: () => void;
  onOpenSettings: () => void;
}

/** One line and at most one action, only when the OS side needs the
 *  person: macOS blocks Maximal, delivers without banners, or hasn't been
 *  asked yet; this build can't post; or there is no app (a plain browser).
 *  Nothing when all is well or the OS can't say (Windows, Linux). */
function PermissionLine({
  inApp,
  permission,
  onAllow,
  onOpenSettings,
}: PermissionLineProps): JSX.Element | null {
  const openSettings =
    permission?.canOpenSettings ?
      <Button size="sm" onClick={onOpenSettings}>
        {t("appearance-notifications-open-settings")}
      </Button>
    : null;
  let text: string;
  let action: JSX.Element | null = null;
  if (!inApp) {
    text = t("appearance-notifications-permission-browser");
  } else if (permission?.state === "denied") {
    text = t("appearance-notifications-permission-denied");
    action = openSettings;
  } else if (permission?.state === "quiet") {
    text = t("appearance-notifications-permission-quiet");
    action = openSettings;
  } else if (permission?.state === "not-asked") {
    text = t("appearance-notifications-permission-not-asked");
    action = (
      <Button size="sm" onClick={onAllow}>
        {t("appearance-notifications-allow")}
      </Button>
    );
  } else if (permission?.state === "unavailable") {
    text = t("appearance-notifications-permission-unavailable");
  } else {
    return null;
  }
  return (
    <div className="card__row notifications-row" data-notifications-permission>
      <p className="panel-status">{text}</p>
      {action}
    </div>
  );
}

/** The test's outcome as a short status; empty before the first test. */
function testStatus(test: TestState): string {
  if (test.phase === "idle") return "";
  if (test.phase === "sending") return t("appearance-notifications-test-sending");
  const { status, reason } = test.result;
  switch (status) {
    case "shown":
      return t("appearance-notifications-test-shown");
    case "sent":
      return t("appearance-notifications-test-sent");
    case "quiet":
      return t("appearance-notifications-test-quiet");
    case "blocked":
      return t("appearance-notifications-test-blocked");
    case "off":
      return t("appearance-notifications-test-off");
    case "unavailable":
      return t("appearance-notifications-test-unavailable");
    case "no-app":
      return t("appearance-notifications-test-no-app");
    case "failed":
    case "pending":
      return t("appearance-notifications-test-failed", {
        reason: reason ?? t("appearance-notifications-test-no-answer"),
      });
  }
}

/**
 * Settings → Appearance → Notifications, laid out like the Dock row above it
 * (`card__head`: title and one hint line beside the switch), then the
 * permission line when there is a problem, then the test: a status line and
 * its button.
 */
export function Notifications(): JSX.Element {
  useLocale();
  const notifications = useNotifications();
  const { settings, test } = notifications;
  const status = testStatus(test);
  return (
    <div className="card" data-notifications-card>
      {notifications.problem && (
        <ProblemCallout problem={notifications.problem} onRetry={notifications.reload} />
      )}
      <div className="card__head">
        <div className="card__main">
          <h3 className="card__title">{t("appearance-notifications-label")}</h3>
          <p className="card__hint">{t("appearance-notifications-sub")}</p>
        </div>
        <Switch
          checked={settings?.enabled ?? true}
          disabled={!settings || notifications.saving}
          onCheckedChange={(next) => void notifications.setEnabled(next)}
          label={t("appearance-notifications-label")}
          hideLabel
        />
      </div>
      <PermissionLine
        inApp={notifications.inApp}
        permission={notifications.permission}
        onAllow={() => void notifications.allow()}
        onOpenSettings={() => void notifications.openSettings()}
      />
      <div className="card__row notifications-row">
        <p className="panel-status" role="status" data-notifications-test-result title={status}>
          {status}
        </p>
        <Button
          size="sm"
          disabled={test.phase === "sending"}
          onClick={() => void notifications.sendTest()}
        >
          {t("appearance-notifications-test")}
        </Button>
      </div>
    </div>
  );
}
