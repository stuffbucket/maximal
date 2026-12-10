import { t } from "../../../i18n";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { ProblemCallout } from "../../components/ProblemCallout";
import { Switch } from "../../components/Switch";
import { useLocale } from "../budget/hooks";

import { type PermissionPrompt, notificationsView } from "./notifications-view";
import { type TestState, useNotifications } from "./useNotifications";

interface PermissionLineProps {
  prompt: PermissionPrompt | null;
  canOpenSettings: boolean;
  onAllow: () => void;
  onOpenSettings: () => void;
}

/**
 * What the OS side needs from the person, only when it needs something.
 * macOS blocking Maximal is the row's focus: an error callout whose one
 * remedy is Open System Settings. The rest are one quiet line with at most
 * one action: not allowed yet (Allow), delivered without banners, a build
 * that can't post, or a plain browser. Nothing when all is well or the OS
 * can't say (Windows, Linux).
 */
function PermissionLine({
  prompt,
  canOpenSettings,
  onAllow,
  onOpenSettings,
}: PermissionLineProps): JSX.Element | null {
  const openSettings =
    canOpenSettings ?
      <Button size="sm" onClick={onOpenSettings}>
        {t("appearance-notifications-open-settings")}
      </Button>
    : null;
  if (prompt === "blocked") {
    return (
      <Callout
        tone="error"
        title={t("appearance-notifications-permission-denied")}
        action={openSettings}
        className="notifications-blocked"
      />
    );
  }
  let text: string;
  let action: JSX.Element | null = null;
  switch (prompt) {
    case "browser":
      text = t("appearance-notifications-permission-browser");
      break;
    case "quiet":
      text = t("appearance-notifications-permission-quiet");
      action = openSettings;
      break;
    case "not-asked":
      text = t("appearance-notifications-permission-not-asked");
      action = (
        <Button size="sm" onClick={onAllow}>
          {t("appearance-notifications-allow")}
        </Button>
      );
      break;
    case "unavailable":
      text = t("appearance-notifications-permission-unavailable");
      break;
    case null:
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
 * (`card__head`: title and one hint line beside the switch), then what the
 * OS needs from the person when it needs something, then the test: a status
 * line and its button. While macOS blocks Maximal the switch shows off and
 * the test can't be sent (`notificationsView`).
 */
export function Notifications(): JSX.Element {
  useLocale();
  const notifications = useNotifications();
  const { settings, test } = notifications;
  const view = notificationsView(notifications.inApp, settings, notifications.permission);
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
          checked={view.switchChecked}
          disabled={view.switchDisabled || notifications.saving}
          onCheckedChange={(next) => void notifications.setEnabled(next)}
          label={t("appearance-notifications-label")}
          hideLabel
        />
      </div>
      <PermissionLine
        prompt={view.prompt}
        canOpenSettings={notifications.permission?.canOpenSettings ?? false}
        onAllow={() => void notifications.allow()}
        onOpenSettings={() => void notifications.openSettings()}
      />
      <div className="card__row notifications-row">
        <p className="panel-status" role="status" data-notifications-test-result title={status}>
          {status}
        </p>
        <Button
          size="sm"
          disabled={!view.canTest || test.phase === "sending"}
          onClick={() => void notifications.sendTest()}
        >
          {t("appearance-notifications-test")}
        </Button>
      </div>
    </div>
  );
}
