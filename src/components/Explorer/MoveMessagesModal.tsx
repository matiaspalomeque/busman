import { useShallow } from "zustand/react/shallow";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore, selectActiveConnection } from "../../store/appStore";
import { useScript } from "../../hooks/useScript";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { Icon } from "../Common/Icon";
import { getDisplayEntity } from "./toolbarActions";
import { extractNamespace } from "../../utils/connection";
import { executeOperation, executeSingleMessage } from "../../utils/executeOperation";
import { SingleActionDetails, useScanBudget } from "./SingleActionDetails";
import { WriteConfirmation } from "./WriteConfirmation";
import type { QueueMode } from "../../types";
import { isDeadLetterMessage, messageOperationKey } from "../../utils/messageOperation";
import { isCanonicalSequenceNumber } from "../../utils/sequenceNumber";

const MODES: QueueMode[] = ["normal", "dlq", "both"];

/** If a queue ends with _error (MassTransit pattern), suggest stripping the suffix. */
function suggestDestQueue(sourceQueue: string): string {
  if (sourceQueue.endsWith("_error")) {
    return sourceQueue.slice(0, -"_error".length);
  }
  return "";
}

export function MoveMessagesModal() {
  const { t } = useTranslation();
  // Capture the intent once. A background selection change must never retarget a move.
  const [context] = useState(() => {
    const state = useAppStore.getState();
    return { conn: selectActiveConnection(state), explorerSelection: state.explorerSelection,
      entities: state.entities, singleMessageMoveTarget: state.singleMessageMoveTarget,
      mode: state.peekMode, generation: state.connectionGeneration };
  });
  const { conn, explorerSelection, entities, singleMessageMoveTarget } = context;
  const generation = useAppStore((state) => state.connectionGeneration);
  const {
    isRunning,
    setIsMoveModalOpen,
    setSingleMessageMoveTarget,
    pendingMessageOperations,
  } = useAppStore(useShallow((state) => ({
    isRunning: state.isRunning,
    setIsMoveModalOpen: state.setIsMoveModalOpen,
    setSingleMessageMoveTarget: state.setSingleMessageMoveTarget,
    pendingMessageOperations: state.pendingMessageOperations,
  })));

  const { runOperation } = useScript();

  const isSingleMessage = singleMessageMoveTarget != null;
  const isSingleMessageDlq = singleMessageMoveTarget ? isDeadLetterMessage(singleMessageMoveTarget) : false;
  const singleMessageKey = singleMessageMoveTarget ? messageOperationKey(singleMessageMoveTarget) : null;
  const singleMessagePending = singleMessageKey ? pendingMessageOperations[singleMessageKey] != null : false;
  const isSubscriptionSource = !isSingleMessage && explorerSelection.kind === "subscription";
  const initialSource = getDisplayEntity(explorerSelection) ?? "";

  const [sourceQueue, setSourceQueue] = useState(initialSource);
  const [destQueue, setDestQueue] = useState(() =>
    isSubscriptionSource ? "" : suggestDestQueue(initialSource),
  );
  const [mode, setMode] = useState<QueueMode>(context.mode);

  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef);

  // Update dest suggestion when source changes (only if dest is still empty or was auto-filled)
  const prevSourceRef = useRef(initialSource);
  useEffect(() => {
    const prev = prevSourceRef.current;
    const suggested = suggestDestQueue(prev);
    // Only auto-update dest if it still matches the previous suggestion
    if (destQueue === suggested || destQueue === "") {
      setDestQueue(suggestDestQueue(sourceQueue));
    }
    prevSourceRef.current = sourceQueue;
  }, [sourceQueue]);

  const close = () => {
    setIsMoveModalOpen(false);
    setSingleMessageMoveTarget(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") close();
  };

  const sameQueueError =
    !isSubscriptionSource &&
    !isSingleMessage &&
    sourceQueue.trim().toLowerCase() === destQueue.trim().toLowerCase() &&
    (mode === "normal" || mode === "both");

  const [approved, setApproved] = useState(false);
  const limit = useScanBudget(isSingleMessage ? conn?.id : undefined);
  const canSubmit =
    !!conn && !conn.readOnly && approved &&
    (!isSingleMessage || (!!limit && isCanonicalSequenceNumber(singleMessageMoveTarget.sequenceNumber))) &&
    generation === context.generation &&
    (isSingleMessage || sourceQueue.trim() !== "") &&
    (!isSingleMessage || isSingleMessageDlq) &&
    destQueue.trim() !== "" &&
    !sameQueueError &&
    !isRunning &&
    !singleMessagePending;

  const handleMove = () => {
    if (!conn || !canSubmit) return;

    const dest = destQueue.trim();
    close();
    const reportError = (error: unknown) => useAppStore.getState().setLastBrowseError(String(error));
    if (singleMessageMoveTarget) {
      if (limit) void executeSingleMessage(runOperation, singleMessageMoveTarget, explorerSelection, "move", limit, dest).catch(reportError);
      return;
    }
    void executeOperation(runOperation, "move_messages", {
      connectionId: conn.id, destQueue: dest, mode,
      ...(explorerSelection.kind === "subscription"
        ? { topicName: explorerSelection.topicName, subscriptionName: explorerSelection.subscriptionName }
        : { sourceQueue: sourceQueue.trim() }),
    }, { runId: crypto.randomUUID() }).catch(reportError);
  };

  const queues = entities?.queues ?? [];

  return (
    <div
      ref={overlayRef}
      className="bm-overlay"
      onClick={(e) => {
        if (e.target === overlayRef.current) close();
      }}
      onKeyDown={handleKeyDown}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="move-dialog-title" className="bm-dialog max-w-lg">
        {/* Header */}
        <div className="bm-dialog-head">
          <h2 id="move-dialog-title" className="flex items-center gap-2.5">
            <Icon name="move" size={18} className="text-azure-700 dark:text-azure-400" />
            {isSingleMessage ? t("explorer.messageContext.moveMessageTitle") : t("explorer.moveModal.title")}
          </h2>
          <button
            aria-label={t("explorer.moveModal.close")}
            onClick={close}
            className="bm-icon-button"
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 space-y-4 overflow-auto px-5 py-4">
          <p className="text-xs break-words text-zinc-600 dark:text-zinc-300">
            {conn?.environment ? `${conn.environment} · ` : ""}{conn?.name} · {conn ? extractNamespace(conn.connectionString) : ""}
          </p>
          {generation !== context.generation && <p role="alert" className="text-xs text-red-600">{t("explorer.moveModal.contextChanged")}</p>}
          {/* Source */}
          <div className="flex flex-col gap-1">
            <label htmlFor="move-source" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {t(isSubscriptionSource ? "explorer.moveModal.sourceEntity" : "explorer.moveModal.sourceQueue")} <span className="text-red-500">*</span>
            </label>
            {isSingleMessage && singleMessageMoveTarget ? (
              <div className="text-xs px-2.5 py-1.5 rounded border border-zinc-300 dark:border-zinc-600 bg-zinc-50 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 opacity-70">
                {sourceQueue}{singleMessageMoveTarget.sequenceNumber != null ? ` #${singleMessageMoveTarget.sequenceNumber}` : ""}
              </div>
            ) : (
              <>
                <input
                  id="move-source"
                  list={isSubscriptionSource ? undefined : "move-source-queues"}
                  type="text"
                  value={sourceQueue}
                  onChange={(e) => setSourceQueue(e.target.value)}
                  readOnly={isSubscriptionSource}
                  placeholder={t("explorer.moveModal.sourcePlaceholder")}
                  className={[
                    "bm-field",
                    isSubscriptionSource ? "opacity-70 cursor-not-allowed" : "",
                  ].join(" ")}
                />
                {!isSubscriptionSource && queues.length > 0 && (
                  <datalist id="move-source-queues">
                    {queues.map((q) => (
                      <option key={q} value={q} />
                    ))}
                  </datalist>
                )}
              </>
            )}
          </div>

          {/* Destination Queue */}
          <div className="flex flex-col gap-1">
            <label htmlFor="move-destination" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {t("explorer.moveModal.destQueue")} <span className="text-red-500">*</span>
            </label>
            <input
              id="move-destination"
              data-dialog-initial-focus
              list="move-dest-queues"
              type="text"
              value={destQueue}
              onChange={(e) => setDestQueue(e.target.value)}
              placeholder={t("explorer.moveModal.destPlaceholder")}
              className="bm-field"
            />
            {queues.length > 0 && (
              <datalist id="move-dest-queues">
                {queues.map((q) => (
                  <option key={q} value={q} />
                ))}
              </datalist>
            )}
            <div className="min-h-4" aria-live="assertive">
              {sameQueueError && (
                <p role="alert" className="text-[10px] text-red-500">{t("explorer.moveModal.errorSameQueue")}</p>
              )}
            </div>
          </div>

          {/* Mode — hidden in single-message mode */}
          {!isSingleMessage && (
            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                {t("explorer.moveModal.mode")}
              </label>
              <div className="flex items-center border border-zinc-300 dark:border-zinc-600 rounded overflow-hidden w-fit">
                {MODES.map((m) => (
                  <button
                    key={m}
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                    className={[
                      "px-3 py-1.5 text-xs transition-colors",
                      mode === m
                        ? "bg-azure-primary text-white"
                        : "text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-700",
                    ].join(" ")}
                  >
                    {t(`modeSelector.${m}`)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {singleMessageMoveTarget && <SingleActionDetails selection={explorerSelection} limit={limit} action="move"
            destination={destQueue.trim()} message={singleMessageMoveTarget} />}
          <WriteConfirmation connection={conn} target={sourceQueue.trim()} onChange={setApproved} />
          {!isSingleMessage && <p className="text-xs font-medium break-words text-zinc-700 dark:text-zinc-200" aria-live="polite">
            {t("explorer.moveModal.scopeSummary", { mode: t(`modeSelector.${mode}`), source: sourceQueue, destination: destQueue || "…" })}
          </p>}
          <div className="flex items-start gap-2 px-3 py-2 rounded bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700">
            <Icon name="alertTriangle" size={14} className="mt-px shrink-0 text-amber-600 dark:text-amber-300" />
            <p className="text-[11px] text-amber-800 dark:text-amber-300">
              {isSingleMessage
                ? t("explorer.messageContext.moveWarning")
                : t("explorer.moveModal.warning")}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="bm-dialog-foot">
          <button
            onClick={close}
            className="bm-button"
          >
            {t("explorer.moveModal.close")}
          </button>
          <button
            onClick={handleMove}
            disabled={!canSubmit}
            className="bm-primary"
          >
            {t("explorer.moveModal.move")}
          </button>
        </div>
      </div>
    </div>
  );
}
