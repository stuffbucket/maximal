import { useEffect, useRef, useState, type MutableRefObject } from "react";

import { t } from "../../../i18n";
import { isNativeShell } from "../../../proxy/browser-auth";
import { revealPath } from "../../../tauri/shell";
import type { ModelfileEntry } from "../../../../../src/lib/config/settings-types";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { EmptyState } from "../../components/EmptyState";
import { ProblemCallout } from "../../components/ProblemCallout";
import { CheckGlyph, ChevronGlyph, NoticeGlyph } from "../connectors/glyphs";

import { ModelfileDetailsDialog } from "./ModelfileDetail";
import { modelfileDotClass, modelfileStateLabel, modelfileWarnings } from "./modelfiles-state";
import { useModelfiles } from "./useModelfiles";

const COPIED_FLASH_MS = 1200;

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

/**
 * The folder as a table, the same as Connectors: name, FROM, status. The name
 * is the row's button (Tab stop, Enter opens); a click anywhere on the row
 * opens it too. Status is a tick when it's active, else a tone dot and a word.
 * An active file whose model can't take some of its settings gets a notice
 * mark; the detail says which.
 */
function ModelfileList({
  files,
  onOpen,
  rowRefs,
}: {
  files: ReadonlyArray<ModelfileEntry>;
  onOpen: (name: string) => void;
  rowRefs: MutableRefObject<Map<string, HTMLButtonElement>>;
}): JSX.Element {
  return (
    <table className="table connector-table modelfile-table">
      <caption className="sr-only">{t("modelfiles-list-caption")}</caption>
      <thead>
        <tr>
          <th scope="col">{t("modelfiles-col-name")}</th>
          <th scope="col">{t("modelfiles-from")}</th>
          <th scope="col">{t("connectors-col-status")}</th>
        </tr>
      </thead>
      <tbody>
        {files.map((entry) => {
          const label = modelfileStateLabel(entry.state);
          const notice = modelfileWarnings(entry).length > 0 && t("modelfiles-switched-off-mark");
          return (
            // The row's button is the keyboard path; the row click is a
            // larger target for the pointer.
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
            <tr
              key={entry.file}
              className="connector-row"
              data-modelfile={entry.name}
              data-state={entry.state}
              onClick={() => onOpen(entry.name)}
            >
              <td>
                <button
                  type="button"
                  className="connector-row__open"
                  aria-haspopup="dialog"
                  ref={(el) => {
                    if (el) rowRefs.current.set(entry.name, el);
                    else rowRefs.current.delete(entry.name);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(entry.name);
                  }}
                >
                  <span className="connector-row__name mono">{entry.name}</span>
                  {notice && (
                    <span className="connector-notice__mark" role="img" aria-label={notice} title={notice}>
                      <NoticeGlyph />
                    </span>
                  )}
                </button>
              </td>
              <td className="connector-row__type mono">{entry.from ?? ""}</td>
              <td>
                <span className="connector-row__status">
                  {entry.state === "active" ? (
                    <span className="connector-row__ok" role="img" aria-label={label} title={label}>
                      <CheckGlyph />
                    </span>
                  ) : (
                    <>
                      <span className={modelfileDotClass(entry.state)} aria-hidden="true" />
                      <span>{label}</span>
                    </>
                  )}
                  <span className="connector-row__chevron" aria-hidden="true">
                    <ChevronGlyph />
                  </span>
                </span>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/**
 * Settings → Models → Modelfiles: every file in the Modelfile folder with its
 * status (docs/modelfiles.md → Status). Opening one shows it in a detail
 * dialog with its on/off switch. Files are written in an editor; this section
 * only reads them and moves them in or out of `models/disabled/`. `inApp`
 * defaults to whether this is the app's own window.
 */
export function Modelfiles({ inApp = isNativeShell() }: { inApp?: boolean }): JSX.Element {
  const { list, isLoading, problem, pending, failures, reload, setEnabled } = useModelfiles();
  const [openName, setOpenName] = useState<string | null>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const open = list?.files.find((entry) => entry.name === openName) ?? null;

  // A change in the folder can remove the file whose dialog is open.
  useEffect(() => {
    if (openName === null || isLoading || problem !== null || !list) return;
    if (list.files.some((entry) => entry.name === openName)) return;
    setOpenName(null);
  }, [isLoading, list, openName, problem]);

  const show = (name: string): void => {
    // Focus the row first, so the native dialog hands focus back to it.
    rowRefs.current.get(name)?.focus();
    setOpenName(name);
  };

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
          <ModelfileList files={list.files} onOpen={show} rowRefs={rowRefs} />
        </>
      )}

      <ModelfileDetailsDialog
        entry={open}
        pending={open !== null && pending.has(open.name)}
        failure={open === null ? undefined : failures.get(open.name)}
        onToggle={(entry) => void setEnabled(entry, entry.disabled)}
        onDismiss={() => setOpenName(null)}
      />
    </section>
  );
}
