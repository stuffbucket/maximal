import { type RefObject, useId, useRef, useState } from "react";

import { t } from "../../../i18n";
import type { MaximalToolsPermission, MaximalToolsView, ToolPermission } from "../../../proxy/client";
import { Button } from "../../components/Button";
import { ModalDialog } from "../../components/ModalDialog";
import { ProblemCallout } from "../../components/ProblemCallout";
import type { Problem } from "../../problems";

import { AppPermissions } from "./AppPermissions";
import { MAXIMAL_TOOLS_ID } from "./connector-state";
import { CloseGlyph, ConnectorTile } from "./glyphs";
import type { ConnectorMutationResult } from "./useConnectors";

interface MaximalToolsDialogProps {
  open: boolean;
  view: MaximalToolsView | null;
  problem: Problem | null;
  onReload: () => void;
  onChange: (access: Record<string, MaximalToolsPermission>) => Promise<ConnectorMutationResult>;
  onDismiss: () => void;
}

/**
 * Maximal's own MCP tools (`maximal_api`) in the plugin detail shell: their
 * name and the App Permissions row (Allow / Block per app and connection),
 * whose one line says what the tools are.
 */
export function MaximalToolsDialog({
  open,
  view,
  problem,
  onReload,
  onChange,
  onDismiss,
}: MaximalToolsDialogProps): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const headingId = useId();

  return (
    <ModalDialog
      open={open}
      className="plugin-details-dialog"
      ariaLabelledBy={open ? headingId : undefined}
      initialFocusRef={headingRef}
      onDismiss={onDismiss}
    >
      {open && (
        <MaximalToolsDetail
          view={view}
          problem={problem}
          headingId={headingId}
          headingRef={headingRef}
          onReload={onReload}
          onChange={onChange}
          onDismiss={onDismiss}
        />
      )}
    </ModalDialog>
  );
}

interface MaximalToolsDetailProps extends Omit<MaximalToolsDialogProps, "open"> {
  headingId: string;
  headingRef: RefObject<HTMLHeadingElement>;
}

function MaximalToolsDetail({
  view,
  problem,
  headingId,
  headingRef,
  onReload,
  onChange,
  onDismiss,
}: MaximalToolsDetailProps): JSX.Element {
  // The change in flight, shown in place of the server's state so the
  // control doesn't snap back for the moment a save takes.
  const [pending, setPending] = useState<Record<string, MaximalToolsPermission> | null>(null);
  const [failed, setFailed] = useState<{ problem: Problem; change: Record<string, MaximalToolsPermission> } | null>(
    null,
  );
  const busy = pending !== null;
  const access: Record<string, ToolPermission> = {
    ...Object.fromEntries((view?.access ?? []).map((target) => [target.id, target.permission])),
    ...pending,
  };

  const save = async (change: Record<string, MaximalToolsPermission>): Promise<void> => {
    setPending(change);
    setFailed(null);
    const result = await onChange(change);
    setPending(null);
    if (!result.ok && result.problem) setFailed({ problem: result.problem, change });
  };

  const setAccess = (id: string, permission: ToolPermission): void => {
    if (busy || permission === "ask") return;
    void save({ [id]: permission });
  };

  return (
    <article className="connector-detail" data-connector={MAXIMAL_TOOLS_ID} aria-busy={busy}>
      <header className="connector-detail__head">
        <ConnectorTile size="lg" />
        <h3 className="connector-detail__name" id={headingId} ref={headingRef} tabIndex={-1}>
          {t("connectors-own-name")}
        </h3>
        <div className="connector-detail__control">
          <span className="connector-detail__saving" role="status" data-active={busy || undefined}>
            {busy ? t("connectors-saving") : ""}
          </span>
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
        {problem && <ProblemCallout problem={problem} onRetry={onReload} onRestarted={onReload} />}
        {failed && (
          <ProblemCallout problem={failed.problem} onRetry={() => void save(failed.change)} onRestarted={onReload} />
        )}

        {view && (
          <section className="connector-section" aria-labelledby={`${MAXIMAL_TOOLS_ID}-access-title`}>
            <div className="connector-section__head">
              <h4 className="connector-section__title" id={`${MAXIMAL_TOOLS_ID}-access-title`}>
                {t("connectors-access-title")}
              </h4>
            </div>
            <AppPermissions
              targets={view.access}
              kind="own"
              permissions={access}
              busy={busy}
              onChange={setAccess}
            />
          </section>
        )}
      </div>
    </article>
  );
}
