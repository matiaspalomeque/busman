import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { useRecoveryCampaign } from "../../hooks/useRecoveryCampaign";
import { selectActiveConnection, useAppStore } from "../../store/appStore";
import type { PeekedMessage } from "../../types";
import { extractNamespace } from "../../utils/connection";
import { isRecoveryCandidate, MAX_RECOVERY_MESSAGES, MAX_RECOVERY_RATE, type RecoveryCandidate } from "../../utils/recoveryCampaign";
import { Icon } from "../Common/Icon";
import { getDisplayEntity } from "./toolbarActions";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { WriteConfirmation } from "./WriteConfirmation";

const PAGE_SIZE = 50;
export function RecoveryButton({ messages }: { messages: PeekedMessage[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const connection = useAppStore(selectActiveConnection);
  return <>
    {connection && !connection.readOnly && messages.some(isRecoveryCandidate) && (
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}
        className="bm-grid-action border-azure-200 bg-azure-50 text-azure-800 dark:border-azure-800 dark:bg-azure-900/30 dark:text-azure-200">
        <Icon name="refresh" size={12} />{t("recovery.open")}
      </button>
    )}
    {open && createPortal(<RecoveryCampaignModal messages={messages} onClose={() => setOpen(false)} />, document.body)}
  </>;
}

function RecoveryRows({ rows, selected, toggle, trialCount }: {
  rows: RecoveryCandidate[];
  selected: Set<string>;
  toggle?: (sequence: string) => void;
  trialCount: number;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const offset = page * PAGE_SIZE;
  return (
    <div className="bm-table-frame">
      <table className="bm-table min-w-[32rem]">
        <thead>
          <tr>
            <th className={toggle ? "w-10" : "w-40"}>{toggle ? "#" : t("recovery.phase")}</th>
            <th className="w-44">{t("recovery.sequence")}</th>
            <th>{t("explorer.grid.colMessageId")}</th>
            <th>{t("explorer.grid.colDeadLetterReason")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(offset, offset + PAGE_SIZE).map(({ sequenceNumber, messageId, deadLetterReason }, index) => (
            <tr key={sequenceNumber} className={toggle && selected.has(sequenceNumber) ? "bg-azure-50 dark:bg-azure-900/25" : ""}>
              <td>{toggle
                ? <input type="checkbox" className="size-3.5 cursor-pointer align-middle accent-azure-700 dark:accent-azure-400" aria-label={t("recovery.choose", { id: messageId, sequence: sequenceNumber })}
                    checked={selected.has(sequenceNumber)} onChange={() => toggle(sequenceNumber)} />
                : t(offset + index < trialCount ? "safety.trial" : "safety.remainder")}</td>
              <td className="selectable font-mono">{sequenceNumber}</td>
              <td className="selectable truncate" title={messageId ?? undefined}>{messageId || "—"}</td>
              <td className="truncate" title={deadLetterReason ?? undefined}>{deadLetterReason || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {pages > 1 && <div className="flex items-center justify-end gap-2 border-t border-zinc-200 p-1 dark:border-zinc-700">
        <button type="button" className="bm-button" disabled={!page} onClick={() => setPage(page - 1)} aria-label={t("explorer.grid.previousPage")}>‹</button>
        <span>{page + 1} / {pages}</span>
        <button type="button" className="bm-button" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} aria-label={t("explorer.grid.nextPage")}>›</button>
      </div>}
    </div>
  );
}

export function RecoveryCampaignModal({ messages, onClose }: { messages: PeekedMessage[]; onClose: () => void }) {
  const { t } = useTranslation();
  const campaign = useRecoveryCampaign(messages);
  const { stage, running, candidates, connection, selection, totals, latest, scanBudget, activeRun } = campaign;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [trial, setTrial] = useState("5");
  const [rate, setRate] = useState("1");
  const [approved, setApproved] = useState(false);
  const canClose = !running || activeRun?.phase === "unknown";
  const dialog = useRef<HTMLDivElement>(null);
  const close = () => {
    if (!canClose) return;
    const state = useAppStore.getState();
    if (latest?.status === "success" && latest.id === state.operationTrayRunId) state.dismissOperationTray();
    onClose();
  };
  useDialogFocus(dialog, close);
  useEffect(() => {
    // A stage change removes the initiating button. Keep Escape and Tab in the dialog.
    if (dialog.current && !dialog.current.contains(document.activeElement)) dialog.current.focus();
  }, [stage]);
  const source = getDisplayEntity(selection) ?? "";
  const destination = selection.kind === "subscription" ? selection.topicName : source;
  const cohort = useMemo(() => candidates.filter((message) => selected.has(message.sequenceNumber)), [candidates, selected]);
  const limitsValid = Number.isInteger(+trial) && +trial >= 1 && +trial <= MAX_RECOVERY_MESSAGES
    && Number.isInteger(+rate) && +rate >= 1 && +rate <= MAX_RECOVERY_RATE;
  const trialCount = Math.min(+trial, cohort.length);
  const reviewing = stage === "preview" || stage === "continue";
  const showingResults = stage === "done" || stage === "continue";
  const canSubmit = campaign.canRun && limitsValid && cohort.length > 0 && cohort.length <= MAX_RECOVERY_MESSAGES;
  const toggle = (sequence: string) => {
    const next = new Set(selected);
    if (next.has(sequence)) next.delete(sequence);
    else next.add(sequence);
    setSelected(next);
  };
  const start = () => {
    if (!reviewing || !approved || !canSubmit) return;
    setApproved(false);
    void campaign.start(cohort, trialCount, +rate);
  };

  return (
    <div className="bm-overlay">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="recovery-title"
        className="bm-dialog max-w-[50rem]">
        <div className="bm-dialog-head">
          <Icon name="refresh" size={18} className="text-azure-700 dark:text-azure-400" />
          <h2 id="recovery-title" className="text-sm font-semibold">{t(`recovery.title.${stage}`)}</h2>
          <button type="button" disabled={!canClose} onClick={close} aria-label={t("connections.close")} className="bm-icon-button"><Icon name="close" size={15} /></button>
        </div>
        <div key={stage} className="min-h-0 space-y-3 overflow-auto px-5 py-4">
          <div className="space-y-1.5 break-words">
            {connection && <div className="bm-muted flex items-center gap-2">
              <EnvironmentBadge connection={connection} />
              <span className="selectable min-w-0 break-words">{connection.name} · {extractNamespace(connection.connectionString)}</span>
            </div>}
            <p className="selectable text-sm font-semibold">{t(selection.kind === "subscription" ? "recovery.topicRoute" : "recovery.queueRoute", { source, destination })}</p>
            {selection.kind === "subscription" && <div className="rounded bg-amber-50 p-2 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">
              <p>{t("safety.fanout")}</p>
              {Array.isArray(campaign.subscriptions) && campaign.subscriptions.length > 0 &&
                <p>{t("recovery.subscriptions", { names: campaign.subscriptions.join(", ") })}</p>}
            </div>}
          </div>
          {campaign.changed && <p role="alert" className="text-red-600">{t("recovery.changed")}</p>}
          {campaign.needsReview && <p role="alert" className="text-amber-700 dark:text-amber-300">{t("safety.blocked")}</p>}
          {campaign.busy && !running && <p role="status">{t("recovery.busy")}</p>}
          {!scanBudget && <p>{t(campaign.error ? "safety.budgetError" : "safety.budgetLoading")}</p>}
          {campaign.error && <p role="alert" className="selectable break-words text-red-600 dark:text-red-400">{campaign.error}</p>}
          {activeRun?.error && <p role="alert" className="text-amber-700 dark:text-amber-300">{activeRun.error}</p>}

          {(stage === "select" || reviewing) && scanBudget && <p className="bm-muted flex items-start gap-2 rounded-md bg-zinc-50 px-3 py-2 dark:bg-zinc-800">
            <Icon name="info" size={14} className="mt-px shrink-0" />
            {t("recovery.scope", { limit: scanBudget })} {t("safety.deferred")}
          </p>}
          {(stage === "select" || stage === "continue") && <>
            <div className="flex flex-wrap items-center gap-4 font-medium">
              {stage === "select" && <label>{t("recovery.trialSize")}
                <input type="number" min={1} max={MAX_RECOVERY_MESSAGES} step={1} value={trial} onChange={(e) => setTrial(e.target.value)} className="bm-field ml-2 w-20 tabular-nums" />
              </label>}
              <label>{t("recovery.rate")}
                <input type="number" min={1} max={MAX_RECOVERY_RATE} step={1} value={rate} onChange={(e) => setRate(e.target.value)} className="bm-field ml-2 w-20 tabular-nums" />
              </label>
            </div>
            {!limitsValid && <p role="alert" className="text-red-600">{t("recovery.limits")}</p>}
          </>}
          {stage === "select" && <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="bm-button" onClick={() => setSelected(new Set(candidates.map((m) => m.sequenceNumber)))}>{t("recovery.selectAll")}</button>
            <button type="button" className="bm-button" onClick={() => setSelected(new Set())}>{t("recovery.clear")}</button>
            <span className="ml-auto font-semibold tabular-nums text-azure-700 dark:text-azure-300">{t("recovery.selected", { count: cohort.length, total: candidates.length })}</span>
          </div>}
          {stage === "preview" && <div>
            <p className="font-semibold">{t("recovery.plan", { count: trialCount, total: cohort.length, rate })}</p>
            <p>{t("safety.remove")} {trialCount < cohort.length && t("recovery.pause", { count: cohort.length - trialCount })}</p>
          </div>}

          {(running || showingResults) && <div role="status" className="space-y-2 rounded-lg border border-azure-100 bg-azure-50 p-3 dark:border-azure-800 dark:bg-azure-900/20">
            <p className="font-medium tabular-nums">{t("recovery.totals", { ...totals, count: totals.returned, pending: cohort.length - totals.settled })}</p>
            {activeRun?.phase === "stopRequested" && <p>{t("explorer.progress.stoppingHelp")}</p>}
            {latest?.status === "stopped" && <p>{t("recovery.stopped")}</p>}
            {showingResults && <>
              <p className={totals.returned ? "font-semibold text-amber-700 dark:text-amber-300" : ""}>{t("recovery.observationHelp")}</p>
              <button type="button" className="bm-button" disabled={campaign.busy || campaign.checking || campaign.changed}
                onClick={() => void campaign.checkReturns()}>{t("recovery.check", { limit: scanBudget })}</button>
              {campaign.checked !== null && <span className="ml-2">{t("recovery.checked", { count: campaign.checked })}</span>}
              {campaign.checkError && <p role="alert" className="break-words text-red-600 dark:text-red-400">{campaign.checkError}</p>}
            </>}
          </div>}
          {(stage === "select" || reviewing) && <RecoveryRows
            rows={stage === "select" ? candidates : stage === "continue" ? cohort.slice(trialCount) : cohort}
            selected={selected} toggle={stage === "select" ? toggle : undefined} trialCount={stage === "continue" ? 0 : trialCount} />}
        </div>
        {reviewing && <div className="max-h-[35vh] shrink-0 overflow-auto border-t border-zinc-200 px-5 py-3 empty:hidden dark:border-zinc-700">
          <WriteConfirmation key={stage} connection={connection} target={source} onChange={setApproved} />
        </div>}
        <div className="bm-dialog-foot">
          {canClose && <button type="button" className="bm-button" onClick={close}>{t(stage === "done" ? "connections.close" : "connections.cancel")}</button>}
          {stage === "select" && <button type="button" disabled={!canSubmit} className="bm-primary" onClick={() => campaign.setStage("preview")}>{t("recovery.preview")}</button>}
          {stage === "preview" && <button type="button" className="bm-button" onClick={() => { setApproved(false); campaign.setStage("select"); }}>{t("recovery.back")}</button>}
          {reviewing && <button type="button" disabled={!canSubmit || !approved} className="bm-primary" onClick={start}>
            {stage === "preview" ? t("recovery.start", { count: trialCount }) : t("recovery.continue", { count: cohort.length - trialCount })}
          </button>}
          {running && <button type="button" className="bm-button" disabled={!activeRun || activeRun.phase === "stopRequested"} onClick={() => void campaign.stop()}>
            {t(activeRun?.phase === "stopRequested" ? "explorer.progress.stopRequested" : "explorer.toolbar.stop")}
          </button>}
        </div>
      </div>
    </div>
  );
}
