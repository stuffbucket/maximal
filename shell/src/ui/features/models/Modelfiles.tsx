import { useEffect, useRef, useState, type MutableRefObject } from "react";

import { t } from "../../../i18n";
import { isNativeShell } from "../../../proxy/browser-auth";
import { revealPath } from "../../../tauri/shell";
import type { ModelfileEntry } from "../../../../../src/lib/config/settings-types";
import { hashWithoutQuery } from "../../../deep-link";
import { Button } from "../../components/Button";
import { Callout } from "../../components/Callout";
import { EmptyState } from "../../components/EmptyState";
import { ProblemCallout } from "../../components/ProblemCallout";
import { useDeepLink } from "../../use-deep-link";
import { CheckGlyph, ChevronGlyph, NoticeGlyph } from "../connectors/glyphs";

import { ModelfileDetailsDialog } from "./ModelfileDetail";
import {
  type ModelfileSelection,
  modelfileDotClass,
  modelfileStateLabel,
  modelfileWarnings,
  selectedModelfile,
} from "./modelfiles-state";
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
 * mark; the detail says which. Rows are keyed by path: two files can share a
 * name, one in `models/` and one in `models/disabled/`.
 */
function ModelfileList({
  files,
  onOpen,
  rowRefs,
}: {
  files: ReadonlyArray<ModelfileEntry>;
  onOpen: (entry: ModelfileEntry) => void;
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
              data-focus-key={entry.name}
              data-file={entry.file}
              data-state={entry.state}
              onClick={() => onOpen(entry)}
            >
              <td>
                <button
                  type="button"
                  className="connector-row__open"
                  aria-haspopup="dialog"
                  ref={(el) => {
                    if (el) rowRefs.current.set(entry.file, el);
                    else rowRefs.current.delete(entry.file);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(entry);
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
  const [selection, setSelection] = useState<ModelfileSelection | null>(null);
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const open = list ? selectedModelfile(list.files, selection) : null;

  // A notification about a Modelfile (`#models?focus=<name>&open=detail`)
  // opens its dialog once the list has it; a file that is gone leaves the list.
  const link = useDeepLink();
  const linked =
    link.section === "models" && link.open === "detail" && link.focus !== null ? link.focus : null;
  const handledLink = useRef<string | null>(null);
  useEffect(() => {
    if (linked === null) {
      handledLink.current = null;
      return;
    }
    if (!list || handledLink.current === linked) return;
    const entry = list.files.find((file) => file.name === linked || file.file === linked);
    if (!entry) return;
    handledLink.current = linked;
    setSelection({ name: entry.name, file: entry.file });
  }, [linked, list]);

  // A change in the folder can remove the file whose dialog is open.
  useEffect(() => {
    if (selection === null || isLoading || problem !== null || !list) return;
    if (selectedModelfile(list.files, selection)) return;
    setSelection(null);
  }, [isLoading, list, problem, selection]);

  const show = (entry: ModelfileEntry): void => {
    // Focus the row first, so the native dialog hands focus back to it.
    rowRefs.current.get(entry.file)?.focus();
    setSelection({ name: entry.name, file: entry.file });
  };

  // The dialog follows its file to the path the PUT's reply gives.
  const toggle = async (entry: ModelfileEntry): Promise<void> => {
    const moved = await setEnabled(entry, entry.disabled);
    if (moved === null || moved === entry.file) return;
    setSelection((current) =>
      current?.file === entry.file ? { name: entry.name, file: moved } : current,
    );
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
        // A frame can move the file before the PUT answers: pending is under
        // the path the switch was turned at.
        pending={open !== null && (pending.has(open.file) || pending.has(selection?.file ?? ""))}
        failure={open === null ? undefined : failures.get(open.file)}
        onToggle={(entry) => void toggle(entry)}
        onDismiss={() => {
          setSelection(null);
          // Closing it ends the notification's link, so it doesn't reopen.
          if (linked !== null) {
            window.history.replaceState(null, "", hashWithoutQuery(window.location.hash));
          }
        }}
      />
    </section>
  );
}
