import { useState } from "react";

import { t } from "../../../i18n";
import { isNativeShell } from "../../../proxy/browser-auth";
import { revealPath } from "../../../tauri/shell";
import type { ModelfileEntry } from "../../../../../src/lib/config/settings-types";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { EmptyState } from "../../components/EmptyState";
import { ProblemCallout } from "../../components/ProblemCallout";
import type { Problem } from "../../problems";

import { modelfileTone } from "./modelfiles-state";
import { useModelfiles } from "./useModelfiles";

const COPIED_FLASH_MS = 1200;

const STATE_KEY: Record<ModelfileEntry["state"], string> = {
  active: "modelfiles-state-active",
  invalid: "modelfiles-state-invalid",
  conflict: "modelfiles-state-conflict",
  unavailable: "modelfiles-state-unavailable",
  disabled: "modelfiles-state-disabled",
};

const POLICY_KEY: Record<NonNullable<ModelfileEntry["policy"]>, string> = {
  drop: "modelfiles-policy-drop",
  warn: "modelfiles-policy-warn",
  error: "modelfiles-policy-error",
};

/**
 * Where the files go, and the way to get there: in the app, a button that
 * shows the folder in the platform's file manager; in a browser, which can't
 * open it, a Copy button for its path.
 */
function FolderAction({ folder, inApp }: { folder: string; inApp: boolean }): JSX.Element {
  const [copied, setCopied] = useState(false);
  const [revealFailed, setRevealFailed] = useState(false);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(folder);
      setCopied(true);
      window.setTimeout(() => setCopied(false), COPIED_FLASH_MS);
    } catch {
      // Clipboard unavailable: the path is on screen to select.
    }
  };

  const reveal = async (): Promise<void> => {
    setRevealFailed(!(await revealPath(folder)));
  };

  return (
    <div className="modelfiles__folder">
      <div className="modelfiles__folder-row">
        <code className="modelfiles__path mono">{folder}</code>
        {inApp ?
          <Button variant="secondary" size="sm" onClick={() => void reveal()}>
            {t("modelfiles-reveal")}
          </Button>
        : <Button
            variant="secondary"
            size="sm"
            aria-label={t("modelfiles-copy-path-aria")}
            onClick={() => void copy()}
          >
            {copied ? t("common-copied") : t("common-copy")}
          </Button>
        }
      </div>
      {revealFailed && <Callout tone="notice" title={t("modelfiles-reveal-failed")} />}
    </div>
  );
}

function ModelfileRow({
  entry,
  pending,
  failure,
  onToggle,
}: {
  entry: ModelfileEntry;
  pending: boolean;
  failure: Problem | undefined;
  onToggle: () => void;
}): JSX.Element {
  const turnOn = entry.disabled;
  const label =
    pending ? t(turnOn ? "modelfiles-enabling" : "modelfiles-disabling")
    : t(turnOn ? "modelfiles-enable" : "modelfiles-disable");
  const warnings = entry.state === "active" ? (entry.warnings ?? []) : [];

  return (
    <li className="modelfile-row" data-state={entry.state} aria-busy={pending || undefined}>
      <div className="modelfile-row__main">
        <div className="modelfile-row__head">
          <span className="modelfile-row__name">{entry.name}</span>
          <span className="modelfile-row__status">
            <span className={`modelfile-dot modelfile-dot--${modelfileTone(entry.state)}`} aria-hidden="true" />
            {t(STATE_KEY[entry.state])}
          </span>
        </div>
        {entry.state !== "active" && entry.reason && (
          <p className="modelfile-row__reason">{entry.reason}</p>
        )}
        {(entry.from !== undefined || entry.policy !== undefined) && (
          <dl className="modelfile-row__facts">
            {entry.from !== undefined && (
              <div>
                <dt>{t("modelfiles-from")}</dt>
                <dd>
                  <code className="mono">{entry.from}</code>
                </dd>
              </div>
            )}
            {entry.policy !== undefined && (
              <div>
                <dt>{t("modelfiles-policy")}</dt>
                <dd>{t(POLICY_KEY[entry.policy])}</dd>
              </div>
            )}
          </dl>
        )}
        {warnings.length > 0 && (
          <div className="modelfile-row__warnings">
            <p className="modelfile-row__warnings-title">{t("modelfiles-warnings")}</p>
            <ul>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
        )}
        {/* The row's own button is the retry, so the banner adds none. */}
        {failure && <ProblemCallout problem={failure} />}
      </div>
      <Button
        variant="secondary"
        size="sm"
        className="modelfile-row__toggle"
        disabled={pending}
        aria-label={
          pending ? undefined : t(turnOn ? "modelfiles-enable-aria" : "modelfiles-disable-aria", { name: entry.name })
        }
        onClick={onToggle}
      >
        {label}
      </Button>
    </li>
  );
}

/**
 * Settings → Models → Modelfiles: every file in the Modelfile folder with its
 * status (docs/modelfiles.md → Status), and a way to turn each one off or on
 * again. Files are written in an editor; this section only reads and moves
 * them. `inApp` defaults to whether this is the app's own window.
 */
export function Modelfiles({ inApp = isNativeShell() }: { inApp?: boolean }): JSX.Element {
  const { list, isLoading, problem, pending, failures, reload, setEnabled } = useModelfiles();

  return (
    <section className="subsection modelfiles" aria-labelledby="modelfiles-title">
      <div className="modelfiles__head">
        <h3 className="subsection__title" id="modelfiles-title">
          {t("modelfiles-title")}
        </h3>
        <p className="modelfiles__intro">{t("modelfiles-intro")}</p>
      </div>

      {problem && (
        <ProblemCallout problem={problem} onRetry={() => void reload()} onRestarted={() => void reload()} />
      )}

      {!isLoading && list && list.files.length === 0 && (
        <EmptyState
          title={t("modelfiles-empty-title")}
          compact
          action={<FolderAction folder={list.folder} inApp={inApp} />}
        >
          <p>{t("modelfiles-empty-body")}</p>
        </EmptyState>
      )}

      {list && list.files.length > 0 && (
        <>
          <FolderAction folder={list.folder} inApp={inApp} />
          <ul className="modelfile-list">
            {list.files.map((entry) => (
              <ModelfileRow
                key={entry.file}
                entry={entry}
                pending={pending.has(entry.name)}
                failure={failures.get(entry.name)}
                onToggle={() => void setEnabled(entry, entry.disabled)}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
