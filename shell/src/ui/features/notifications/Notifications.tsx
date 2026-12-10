import { t } from "../../../i18n";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { ProblemCallout } from "../../components/ProblemCallout";
import { Switch } from "../../components/Switch";
import { cx } from "../../components/cx";
import { useLocale } from "../budget/hooks";

import {
  type PermissionPrompt,
  type TestButtonView,
  type TestState,
  notificationsView,
  testButtonView,
} from "./notifications-view";
import { useNotifications } from "./useNotifications";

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

const TEST_LABELS: ReadonlyArray<TestButtonView["label"]> = [
  "appearance-notifications-test",
  "appearance-notifications-test-sent",
  "appearance-notifications-test-not-shown",
  "appearance-notifications-test-failed",
];

function detailText(detail: TestButtonView["detail"]): string {
  if (!detail) return "";
  return "reason" in detail ? detail.reason : t(detail.key);
}

/**
 * "Send test notification", whose label briefly reports what happened
 * ("Sent ✓", "Not shown", "Failed") and then reads as before. Every label
 * shares one grid cell, so the button keeps the widest one's width and they
 * crossfade (150ms; instant under reduced motion). Anything worth more than
 * the label is in the tooltip, and a polite live region announces it.
 */
function TestButton({
  test,
  onSend,
}: {
  test: TestState;
  onSend: () => void;
}): JSX.Element {
  const face = testButtonView(test, Date.now());
  const detail = detailText(face.detail);
  const announcement =
    test.phase === "done" && face.label !== "appearance-notifications-test" ?
      [t(face.label), detail].filter(Boolean).join(". ")
    : "";
  return (
    <>
      <Button
        size="sm"
        className={cx(face.confirmed && "btn--confirmed")}
        disabled={face.busy}
        aria-busy={face.busy}
        aria-disabled={!face.pressable}
        title={detail || undefined}
        onClick={face.pressable ? onSend : undefined}
        data-notifications-test
      >
        <span className="btn__labels">
          {TEST_LABELS.map((label) => (
            <span key={label} aria-hidden={label !== face.label}>
              {t(label)}
            </span>
          ))}
        </span>
      </Button>
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </>
  );
}

/**
 * Settings → Appearance → Notifications, laid out like the Dock row above it
 * (`card__head`: title and one hint line beside the switch), then what the
 * OS needs from the person when it needs something, then the test button,
 * only while a test can show something (`notificationsView`). While macOS
 * blocks Maximal the switch shows off and the block is the row's focus.
 */
export function Notifications(): JSX.Element {
  useLocale();
  const notifications = useNotifications();
  const { settings, test } = notifications;
  const view = notificationsView(notifications.inApp, settings, notifications.permission);
  return (
    <div className="card" data-notifications-card data-focus-key="notifications">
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
      {view.showTest && (
        <div className="card__row notifications-test">
          <TestButton test={test} onSend={() => void notifications.sendTest()} />
        </div>
      )}
    </div>
  );
}
