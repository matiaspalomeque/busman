import { useShallow } from "zustand/react/shallow";
import { useEffect, useState } from "react";
import { MessageBody, ExpandedMessageBody } from "./MessageBody";
import { useTranslation } from "react-i18next";
import { useAppStore, selectActiveConnection } from "../../store/appStore";
import { useResizable } from "../../hooks/useResizable";
import { formatTimestamp as formatTime } from "./entityDetailsFormat";
import { useScript } from "../../hooks/useScript";
import { findMessageReplay, isDeadLetterMessage, messageOperationKey } from "../../utils/messageOperation";
import { ReplayFeedback } from "./ReplayFeedback";
import { isCanonicalSequenceNumber } from "../../utils/sequenceNumber";
import { executeSingleMessage } from "../../utils/executeOperation";
import { getDisplayEntity } from "./toolbarActions";
import { openResend } from "./messageActions";
import { InvestigationModal } from "./InvestigationModals";
import { ConfirmModal } from "./ToolbarControls";
import { SingleActionDetails, useScanBudget } from "./SingleActionDetails";

// ─── Section header ────────────────────────────────────────────────────────────

function SectionHeader({ label }: { label: string }) {
  return (
    <div className="px-3 py-1.5 bg-zinc-50 dark:bg-zinc-800/60 border-b border-zinc-200 dark:border-zinc-700">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
        {label}
      </span>
    </div>
  );
}

// ─── Property row ─────────────────────────────────────────────────────────────

function PropRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col px-3 py-1.5 border-b border-zinc-100 dark:border-zinc-800">
      <span className="bm-muted">{label}</span>
      <span className="text-xs text-azure-dark dark:text-zinc-200 selectable break-words">
        {value}
      </span>
    </div>
  );
}

// ─── PropertiesPanel ─────────────────────────────────────────────────────────

export function PropertiesPanel() {
  const { t } = useTranslation();
  const {
    selectedMessage,
    setSelectedMessage,
    propertiesPanelWidth,
    setPropertiesPanelWidth,
  } = useAppStore(useShallow((state) => ({
    selectedMessage: state.selectedMessage,
    setSelectedMessage: state.setSelectedMessage,
    propertiesPanelWidth: state.propertiesPanelWidth,
    setPropertiesPanelWidth: state.setPropertiesPanelWidth,
  })));
  const { runOperation, isRunning } = useScript();
  const pending = useAppStore((state) => {
    const key = state.selectedMessage && messageOperationKey(state.selectedMessage);
    return key ? state.pendingMessageOperations[key] != null : false;
  });
  const conn = useAppStore(selectActiveConnection);
  const selection = useAppStore(state => state.explorerSelection);
  const [confirm, setConfirm] = useState(false);
  const [trace, setTrace] = useState(false);
  const confirmOperations = useAppStore(state => state.confirmOperations);
  const direct = !confirmOperations && !!selectedMessage;
  const limit = useScanBudget(confirm || direct ? conn?.id : undefined);
  const [resendError, setResendError] = useState<string | null>(null);
  const replayEntry = useAppStore((state) => state.selectedMessage
    ? findMessageReplay(state.eventLog, state.activeConnectionId, state.explorerSelection, state.selectedMessage) : undefined);
  const [tab, setTab] = useState<"body" | "properties" | "failure">("body");
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { setTab("body"); setExpanded(false); setConfirm(false); setTrace(false); setResendError(null); }, [selectedMessage]);

  const { widthRef, onPointerDown } = useResizable({
    initialWidth: propertiesPanelWidth,
    minWidth: 200,
    maxWidth: 600,
    direction: "left",
    onDragEnd: setPropertiesPanelWidth,
  });
  widthRef.current = propertiesPanelWidth;
  if (!selectedMessage) return null;

  const appProps = selectedMessage.applicationProperties;

  const deadLetter = isDeadLetterMessage(selectedMessage);
  const disabled = pending || isRunning || !conn || conn.readOnly || selection.kind === "none";
  const handleResend = async () => {
    if (disabled || !limit) return;
    setConfirm(false);
    setResendError(null);
    try {
      const { exitCode, errorMessage } = await executeSingleMessage(runOperation, selectedMessage, selection, "replay", limit);
      if (exitCode !== 0 && useAppStore.getState().selectedMessage === selectedMessage) {
        setResendError(errorMessage ?? t("explorer.properties.resendFailed"));
      }
    } catch (error) {
      if (useAppStore.getState().selectedMessage === selectedMessage) setResendError(String(error));
    }
  };

  return (
    <aside
      aria-label={t("explorer.properties.messageDetail")}
      className="message-detail relative shrink-0 flex flex-col border-l border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 overflow-hidden"
      style={{ width: propertiesPanelWidth }}
    >
      {/* Drag handle — left edge */}
      <div
        onPointerDown={onPointerDown}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("explorer.properties.resizePanel")}
        title={t("explorer.properties.resizePanel")}
        className="message-detail-resizer absolute top-0 left-0 h-full w-1.5 cursor-col-resize group z-10"
      >
        <div className="absolute inset-y-0 left-0 w-px bg-transparent group-hover:bg-azure-primary/40 group-active:bg-azure-primary/70 transition-colors" />
      </div>

      <div className="flex items-center justify-between gap-3 px-3 py-2 border-b border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/60">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
            {t("explorer.properties.messageDetail")}
          </div>
          <div className="text-xs text-azure-dark dark:text-zinc-200 truncate selectable">
            {selectedMessage.messageId ?? "—"}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setSelectedMessage(null)}
          aria-label={t("explorer.properties.close")}
          title={t("explorer.properties.close")}
          className="shrink-0 rounded border border-zinc-200 dark:border-zinc-700 px-2 py-1 text-[11px] text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 focus:outline-none focus:ring-1 focus:ring-azure-primary transition-colors"
        >
          {t("explorer.properties.close")}
        </button>
      </div>

      {replayEntry && <ReplayFeedback entry={replayEntry} />}
      {selectedMessage.deadLetterReason && <p className="px-3 py-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 break-words">{selectedMessage.deadLetterReason}</p>}
      <div role="tablist" aria-label={t("explorer.properties.messageDetail")} className="flex border-b border-zinc-200 dark:border-zinc-700 px-2">
        {(["body", "properties", "failure"] as const).map((value, index, tabs) => <button key={value} role="tab" id={`message-tab-${value}`} aria-selected={tab === value} aria-controls={`message-panel-${value}`} tabIndex={tab === value ? 0 : -1}
          onClick={() => setTab(value)} onKeyDown={(event) => {
            const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!delta) return;
            event.preventDefault();
            const next = tabs[(index + delta + tabs.length) % tabs.length];
            setTab(next); document.getElementById(`message-tab-${next}`)?.focus();
          }}
          className={`px-3 py-2 text-xs border-b-2 ${tab === value ? "border-azure-primary text-azure-primary" : "border-transparent text-zinc-500"}`}>{t(`explorer.properties.${value}`)}</button>)}
      </div>
      <div role="tabpanel" id={`message-panel-${tab}`} aria-labelledby={`message-tab-${tab}`} className="flex-1 overflow-y-auto min-h-0 flex flex-col">
        {tab === "body" && <MessageBody key={selectedMessage.messageId ?? selectedMessage.sequenceNumber} body={selectedMessage.body} binary={selectedMessage.bodyEncoding === "base64"} onExpand={() => setExpanded(true)} />}
        {tab === "failure" && <div>
          <PropRow label={t("explorer.properties.deadLetterReason")} value={selectedMessage.deadLetterReason || t("explorer.properties.noFailure")} />
          <PropRow label={t("explorer.properties.deadLetterDescription")} value={selectedMessage.deadLetterErrorDescription || "—"} />
          <PropRow label={t("explorer.properties.source")} value={selectedMessage._source} />
        </div>}
        {tab === "properties" && <div>
          <PropRow label={t("explorer.properties.messageId")} value={selectedMessage.messageId ?? "—"} />
          {selectedMessage.sequenceNumber != null && (
            <PropRow label={t("explorer.properties.sequenceNumber")} value={String(selectedMessage.sequenceNumber)} />
          )}
          <PropRow label={t("explorer.properties.enqueuedTime")} value={formatTime(selectedMessage.enqueuedTimeUtc)} />
          <PropRow label={t("explorer.properties.expiresAt")} value={formatTime(selectedMessage.expiresAtUtc)} />
          {selectedMessage.subject && (
            <PropRow label={t("explorer.properties.subject")} value={selectedMessage.subject} />
          )}
          {selectedMessage.contentType && (
            <PropRow label={t("explorer.properties.contentType")} value={selectedMessage.contentType} />
          )}
          {selectedMessage.correlationId && (
            <PropRow label={t("explorer.properties.correlationId")} value={
              <button className="break-all text-left text-azure-700 underline decoration-azure-300 underline-offset-2 dark:text-azure-300" title={t("investigations.trace")}
                onClick={() => setTrace(true)}>{selectedMessage.correlationId}</button>
            } />
          )}
          {selectedMessage.deadLetterReason && (
            <PropRow
              label={t("explorer.properties.deadLetterReason")}
              value={
                <span className="text-amber-600 dark:text-amber-400">
                  {selectedMessage.deadLetterReason}
                </span>
              }
            />
          )}
          {selectedMessage.deadLetterErrorDescription && (
            <PropRow
              label={t("explorer.properties.deadLetterDescription")}
              value={selectedMessage.deadLetterErrorDescription}
            />
          )}
          {selectedMessage._source && (
            <PropRow label={t("explorer.properties.source")} value={selectedMessage._source} />
          )}

          {/* Application properties */}
          {appProps && Object.keys(appProps).length > 0 && (
            <>
              <SectionHeader label={t("explorer.properties.applicationProperties")} />
              {Object.entries(appProps).map(([k, v]) => (
                <PropRow key={k} label={k} value={String(v ?? "")} />
              ))}
            </>
          )}

        </div>}
          {/* Resend action */}
          <div className="px-3 pb-3">
            {resendError && <p role="alert" className="mb-2 text-xs text-red-600 dark:text-red-400 break-words">{resendError}</p>}
            {direct && limit === null && <p role="alert" className="text-xs text-red-600">{t("safety.budgetError")}</p>}
            {!deadLetter && <button type="button" disabled={disabled}
              onClick={() => openResend(selectedMessage, useAppStore.getState())}
              title={t("safety.activeCopy")}
              className="bm-primary mb-2 w-full whitespace-normal">{t("safety.copy")}</button>}
            <button
              type="button"
              onClick={() => confirmOperations ? setConfirm(true) : void handleResend()}
              disabled={disabled || (direct && !limit) || !isCanonicalSequenceNumber(selectedMessage.sequenceNumber)}
              aria-busy={pending}
              className="bm-button w-full whitespace-normal"
            >
              {t(pending ? "explorer.properties.resending" : deadLetter ? "explorer.properties.resend" : "safety.consume")}
            </button>
          </div>
      </div>
      {trace && selectedMessage.correlationId && <InvestigationModal initialCorrelationId={selectedMessage.correlationId} onClose={() => setTrace(false)} />}
      {confirm && <ConfirmModal title={t("safety.consume")} connection={conn} target={getDisplayEntity(selection) ?? ""}
        disabled={disabled || !limit}
        message={<SingleActionDetails limit={limit} selection={selection} message={selectedMessage} action="replay" />}
        onConfirm={() => void handleResend()} onCancel={() => setConfirm(false)} />}
      {expanded && <ExpandedMessageBody body={selectedMessage.body} binary={selectedMessage.bodyEncoding === "base64"} onClose={() => setExpanded(false)} />}
    </aside>
  );
}
