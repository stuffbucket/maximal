import { useId, useRef, type RefObject } from "react";

import { t } from "../../../i18n";
import type { ModelfileEntry } from "../../../../../src/lib/config/settings-types";
import { Button } from "../../components/Button";
import { ModalDialog } from "../../components/ModalDialog";
import { ProblemCallout } from "../../components/ProblemCallout";
import { Switch } from "../../components/Switch";
import type { Problem } from "../../problems";
import { CloseGlyph } from "../connectors/glyphs";

import { modelfileDotClass, modelfileStateLabel, modelfileWarnings, POLICY_KEY } from "./modelfiles-state";

interface ModelfileDetailProps {
  /** The file the dialog shows; null closes it. Always the list's current copy. */
  entry: ModelfileEntry | null;
  pending: boolean;
  failure: Problem | undefined;
  onToggle: (entry: ModelfileEntry) => void;
  onDismiss: () => void;
}

/**
 * One Modelfile in the same large native modal as a connector: the name and an
 * on/off switch pinned at the top, then its status line, what its model can't
 * take, what it is (names, FROM, policy, path) and the file as written. The
 * list stays mounted behind it, and live changes land here too.
 */
export function ModelfileDetailsDialog({
  entry,
  pending,
  failure,
  onToggle,
  onDismiss,
}: ModelfileDetailProps): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();

  return (
    <ModalDialog
      open={entry !== null}
      className="plugin-details-dialog"
      ariaLabelledBy={entry ? headingId : undefined}
      initialFocusRef={headingRef}
      onDismiss={onDismiss}
    >
      {entry && (
        <ModelfileDetail
          entry={entry}
          pending={pending}
          failure={failure}
          headingId={headingId}
          headingRef={headingRef}
          onToggle={() => onToggle(entry)}
          onDismiss={onDismiss}
        />
      )}
    </ModalDialog>
  );
}

function ModelfileDetail({
  entry,
  pending,
  failure,
  headingId,
  headingRef,
  onToggle,
  onDismiss,
}: {
  entry: ModelfileEntry;
  pending: boolean;
  failure: Problem | undefined;
  headingId: string;
  headingRef: RefObject<HTMLHeadingElement>;
  onToggle: () => void;
  onDismiss: () => void;
}): JSX.Element {
  const enabled = !entry.disabled;
  const warnings = modelfileWarnings(entry);
  const names = [entry.name, ...entry.aliases];
  const section = (key: string): string => `${headingId}-${key}`;

  return (
    <article className="connector-detail" data-modelfile={entry.name} data-state={entry.state} aria-busy={pending}>
      <header className="connector-detail__head">
        <h3 className="connector-detail__name mono" id={headingId} ref={headingRef} tabIndex={-1}>
          {entry.name}
        </h3>
        <div className="connector-detail__control">
          {/* Always present so assistive tech announces its text changing. */}
          <span className="connector-detail__saving" role="status" data-active={pending || undefined}>
            {pending ? t("connectors-saving") : ""}
          </span>
          {/* Stays enabled while saving so focus isn't dropped; a second
              change waits for the first (the controlled value snaps back). */}
          <Switch
            checked={enabled}
            onCheckedChange={() => {
              if (!pending) onToggle();
            }}
            label={enabled ? t("connectors-switch-on") : t("connectors-switch-off")}
          />
        </div>
        <Button
          variant="ghost"
          className="btn--icon connector-detail__close"
          aria-label={t("common-close")}
          onClick={onDismiss}
        >
          <CloseGlyph />
        </Button>
      </header>

      <div className="connector-detail__body">
        <div className="connector-status">
          <p className="connector-status__line" role="status">
            <span className={modelfileDotClass(entry.state)} aria-hidden="true" />
            {modelfileStateLabel(entry.state)}
          </p>
          {entry.reason && <p className="connector-status__detail">{entry.reason}</p>}
        </div>

        {/* The switch is the retry, so the banner adds none. */}
        {failure && <ProblemCallout problem={failure} />}

        {warnings.length > 0 && (
          <section className="connector-section" aria-labelledby={section("off")}>
            <div className="connector-section__head">
              <h4 className="connector-section__title" id={section("off")}>
                {t("modelfiles-warnings")}
              </h4>
            </div>
            <ul className="modelfile-warnings">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </section>
        )}

        <section className="connector-section" aria-labelledby={section("about")}>
          <div className="connector-section__head">
            <h4 className="connector-section__title" id={section("about")}>
              {t("connectors-about-title")}
            </h4>
          </div>
          <dl className="kv">
            <div className="kv__row">
              <dt>{t("modelfiles-names")}</dt>
              <dd className="mono connector-about__value">{names.join(", ")}</dd>
            </div>
            {entry.from !== undefined && (
              <div className="kv__row">
                <dt>{t("modelfiles-from")}</dt>
                <dd className="mono connector-about__value">{entry.from}</dd>
              </div>
            )}
            {entry.policy !== undefined && (
              <div className="kv__row">
                <dt>{t("modelfiles-policy")}</dt>
                <dd>{t(POLICY_KEY[entry.policy])}</dd>
              </div>
            )}
            <div className="kv__row">
              <dt>{t("modelfiles-file")}</dt>
              <dd className="mono connector-about__value">{entry.file}</dd>
            </div>
          </dl>
        </section>

        <section className="connector-section" aria-labelledby={section("text")}>
          <div className="connector-section__head">
            <h4 className="connector-section__title" id={section("text")}>
              {t("modelfiles-text")}
            </h4>
          </div>
          <pre className="modelfile-text mono">{entry.text}</pre>
        </section>
      </div>
    </article>
  );
}
