import { useShallow } from "zustand/react/shallow";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore, selectActiveConnection } from "../../store/appStore";
import { MAX_LOADED_BYTES, MAX_LOADED_MESSAGES } from "../../store/messageSlice";
import { useScript } from "../../hooks/useScript";
import { Icon } from "../Common/Icon";
import { extractNamespace } from "../../utils/connection";
import { describeOperation, executeOperation } from "../../utils/executeOperation";
import { peekArgv } from "../../utils/peekArgv";
import { CompareModal, InvestigationModal } from "./InvestigationModals";
import { ConnectionSelector } from "./ConnectionSelector";
import { incrementSequenceNumber } from "../../utils/sequenceNumber";
import { PeekResultSchema, safeInvoke } from "../../schemas/ipc";
import type { PeekSource } from "../../types";
import {
  buildEmptyMessagesParams,
  getDisplayEntity,
  buildReplayParams,
  buildRepublishSubscriptionDlqParams,
  canManageRulesSelection,
  canReplaySelection,
  canRepublishSelection,
} from "./toolbarActions";
import { ConfirmModal, ModeSelector, MoreActionsDropdown, ToolbarButton } from "./ToolbarControls";

// ─── Toolbar ──────────────────────────────────────────────────────────────────

export function Toolbar() {
  const { t } = useTranslation();
  const countInputId = useId();
  const conn = useAppStore(selectActiveConnection);
  const {
    explorerSelection,
    peekMode,
    setPeekMode,
    peekMessages,
    lastPeekNormalMaxSeqNum,
    lastPeekDlqMaxSeqNum,
    truncatedPeekSources,
    isRunning,
    setIsSendModalOpen,
    setIsMoveModalOpen,
    setIsSettingsModalOpen,
    setIsSubscriptionRulesModalOpen,
    isInsightsPanelOpen,
    setIsInsightsPanelOpen,
    clearPeekResults,
    setPeekResults,
    appendPeekResults,
    setSelectedMessage,
    clearGridFilters,
    setGridPage,
    addEventLogEntry,
    updateEventLogEntry,
    setLastBrowseError,
  } = useAppStore(useShallow((state) => ({
    explorerSelection: state.explorerSelection,
    peekMode: state.peekMode,
    setPeekMode: state.setPeekMode,
    peekMessages: state.peekMessages,
    lastPeekNormalMaxSeqNum: state.lastPeekNormalMaxSeqNum,
    lastPeekDlqMaxSeqNum: state.lastPeekDlqMaxSeqNum,
    truncatedPeekSources: state.truncatedPeekSources,
    isRunning: state.isRunning,
    setIsSendModalOpen: state.setIsSendModalOpen,
    setIsMoveModalOpen: state.setIsMoveModalOpen,
    setIsSettingsModalOpen: state.setIsSettingsModalOpen,
    setIsSubscriptionRulesModalOpen: state.setIsSubscriptionRulesModalOpen,
    isInsightsPanelOpen: state.isInsightsPanelOpen,
    setIsInsightsPanelOpen: state.setIsInsightsPanelOpen,
    clearPeekResults: state.clearPeekResults,
    setPeekResults: state.setPeekResults,
    appendPeekResults: state.appendPeekResults,
    setSelectedMessage: state.setSelectedMessage,
    clearGridFilters: state.clearGridFilters,
    setGridPage: state.setGridPage,
    addEventLogEntry: state.addEventLogEntry,
    updateEventLogEntry: state.updateEventLogEntry,
    setLastBrowseError: state.setLastBrowseError,
  })));
  const { runOperation } = useScript();
  const atomicOperationCount = useAppStore((state) => Object.values(state.activeOperationRuns).filter((run) => run.scope === "atomic").length);

  const [peekCount, setPeekCount] = useState(100);
  const [browsing, setBrowsing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tool, setTool] = useState<"investigate" | "compare" | null>(null);
  const canCompare = useAppStore(state => state.connections.length > 1);
  const [actionToConfirm, setConfirm] = useState<"receive" | "replay" | "republish" | null>(null);

  const hasSelection = explorerSelection.kind !== "none";
  const entityName =
    explorerSelection.kind === "queue"
      ? explorerSelection.queueName
      : explorerSelection.kind === "subscription"
        ? explorerSelection.subscriptionName
        : null;
  const entityType =
    explorerSelection.kind === "queue"
      ? ("Queue" as const)
      : explorerSelection.kind === "subscription"
        ? ("Subscription" as const)
        : ("Queue" as const);

  const canReplay = canReplaySelection(explorerSelection);
  const canRepublish = canRepublishSelection(explorerSelection);
  const canManageRules = canManageRulesSelection(explorerSelection);

  const busy = browsing || loadingMore || isRunning || atomicOperationCount > 0;

  // A shared frame reads Normal first. Give the last interrupted source first access
  // to the remaining grid budget, always using that source's own sequence cursor.
  const priority = truncatedPeekSources[truncatedPeekSources.length - 1];
  const bothSources: PeekSource[] = priority === "dlq" ? ["dlq", "normal"] : ["normal", "dlq"];
  const sources = peekMode === "both" ? bothSources : [peekMode];
  const hasCursor = lastPeekNormalMaxSeqNum !== null || lastPeekDlqMaxSeqNum !== null;
  const continuation = sources.flatMap((source) => {
    const cursor = source === "normal" ? lastPeekNormalMaxSeqNum : lastPeekDlqMaxSeqNum;
    if (cursor === null) {
      return truncatedPeekSources.includes(source) || (peekMode === "both" && hasCursor) ? [{ source, start: "" }] : [];
    }
    const start = incrementSequenceNumber(cursor);
    return start === null ? [] : [{ source, start }];
  });

  // ── Browse / Peek ──────────────────────────────────────────────────────────
  const isCurrentSelection = (generation: number) => {
    const state = useAppStore.getState();
    // Returning to the same entity starts a new selection with fresh cursors.
    return state.explorerSelection === explorerSelection
      && state.activeConnectionId === conn?.id
      && state.connectionGeneration === generation;
  };

  const handleBrowse = async () => {
    if (!conn || explorerSelection.kind === "none" || !entityName) return;

    const runId = crypto.randomUUID();
    const namespace = extractNamespace(conn.connectionString);
    const requestConnId = conn.id;
    const requestGeneration = useAppStore.getState().connectionGeneration;

    const argv = peekArgv(explorerSelection, peekCount, peekMode);

    addEventLogEntry({
      id: runId,
      time: new Date().toISOString(),
      namespace,
      entity: entityName,
      entityType,
      operation: "Browse",
      status: "running",
    });

    clearPeekResults();
    setSelectedMessage(null);
    clearGridFilters();
    setGridPage(1);
    setLastBrowseError(null);
    setBrowsing(true);

    try {
      const result = await safeInvoke("peek_messages", PeekResultSchema, {
        args: {
          argv,
          connectionId: requestConnId,
          runId,
        },
      });
      if (!isCurrentSelection(requestGeneration)) {
        updateEventLogEntry(runId, "stopped", "Browse result ignored because selection changed");
        return;
      }
      setPeekResults(result.messages, result.truncatedSources);
      updateEventLogEntry(runId, "success");
    } catch (err) {
      const msg = String(err);
      if (isCurrentSelection(requestGeneration)) setLastBrowseError(msg);
      updateEventLogEntry(runId, "error", msg);
    } finally {
      setBrowsing(false);
    }
  };

  // ── Load More (append next batch, per-source sequence tracking) ───────────
  const handleLoadMore = async () => {
    if (!conn || explorerSelection.kind === "none" || !entityName) return;

    const runId = crypto.randomUUID();
    const namespace = extractNamespace(conn.connectionString);
    const requestConnId = conn.id;
    const requestGeneration = useAppStore.getState().connectionGeneration;
    const canAppend = () => isCurrentSelection(requestGeneration) && useAppStore.getState().hasBrowsed;

    addEventLogEntry({
      id: runId,
      time: new Date().toISOString(),
      namespace,
      entity: entityName,
      entityType,
      operation: "Browse",
      status: "running",
    });

    setLastBrowseError(null);
    setLoadingMore(true);

    const buildArgv = (mode: PeekSource, start: string) => peekArgv(explorerSelection, peekCount, mode, start);

    const invokeArgs = (argv: string[]) => ({
      argv,
      connectionId: requestConnId,
      runId,
    });

    const sourceErrors: string[] = [];
    try {
      for (const { source, start } of continuation) {
        const result = await safeInvoke("peek_messages", PeekResultSchema, {
          args: invokeArgs(buildArgv(source, start)),
        }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
        if (!canAppend()) {
          updateEventLogEntry(runId, "stopped", "Browse result ignored because the loaded view changed");
          return;
        }
        if ("error" in result) {
          const detail = peekMode === "both" ? `${t(`modeSelector.${source}`)}: ${result.error}` : result.error;
          sourceErrors.push(detail);
          setLastBrowseError(sourceErrors.join("\n"));
          // Native cancellation stops the whole run. Otherwise the other source still has its own cursor.
          if (result.error === "Operation cancelled.") break;
          continue;
        }
        appendPeekResults(result.messages, source, result.truncatedSources);
        const loaded = useAppStore.getState();
        // A record can be too large for the remaining room while the other source still fits.
        if (loaded.loadedMessageBytes >= MAX_LOADED_BYTES || loaded.peekMessages.length >= MAX_LOADED_MESSAGES) break;
      }
      const error = sourceErrors.length ? sourceErrors.join("\n") : undefined;
      updateEventLogEntry(runId, error === undefined ? "success" : "error", error);
    } catch (err) {
      const msg = [...sourceErrors, String(err)].join("\n");
      if (canAppend()) setLastBrowseError(msg);
      updateEventLogEntry(runId, "error", msg);
    } finally {
      setLoadingMore(false);
    }
  };

  const confirmOperations = useAppStore(state => state.confirmOperations);
  const buildConfirmation = (confirm: typeof actionToConfirm) => {
    if (!conn || conn.readOnly || !confirm) return null;
    const options = () => ({ runId: crypto.randomUUID() });
    if (confirm === "republish") {
      const params = buildRepublishSubscriptionDlqParams(explorerSelection, conn.id);
      if (!params) return null;
      const { entity, scope } = describeOperation("republish_subscription_dlq", params);
      return {
        entity,
        message: t("explorer.toolbar.confirmRepublish", { entity, topic: scope.destination }),
        run: () => executeOperation(runOperation, "republish_subscription_dlq", params, options()),
      };
    }
    if (confirm === "replay") {
      const params = buildReplayParams(explorerSelection, conn.id);
      if (!params) return null;
      const { entity } = describeOperation("move_messages", params);
      return {
        entity, message: t("explorer.toolbar.confirmReplay", { entity }),
        run: () => executeOperation(runOperation, "move_messages", params, options()),
      };
    }
    const params = buildEmptyMessagesParams(explorerSelection, peekMode, conn.id);
    if (!params) return null;
    const { entity, scope } = describeOperation("empty_messages", params);
    return {
      entity, message: t("explorer.toolbar.confirmReceive", { entity, mode: scope.mode }),
      run: () => executeOperation(runOperation, "empty_messages", params, options()),
    };
  };
  const confirmation = buildConfirmation(actionToConfirm);
  const requestOperation = (action: NonNullable<typeof actionToConfirm>) => {
    if (busy) return;
    if (confirmOperations) return setConfirm(action);
    void buildConfirmation(action)?.run().catch(error => setLastBrowseError(String(error)));
  };

  const messageBudgetReached = useAppStore((state) => state.messageBudgetReached);
  const loadMoreDisabled = messageBudgetReached || !hasSelection || busy || continuation.length === 0;
  const interrupted = truncatedPeekSources.filter((source) => peekMode === "both" || peekMode === source);
  const cursorTitles = continuation.filter(({ start }) => start !== "").map(({ start }) =>
    t("explorer.toolbar.loadMoreFromSeq", { count: peekCount, seq: start }));
  const loadMoreTitle = interrupted.length > 0
    ? t("explorer.grid.partialPage", { sources: interrupted.map((source) => t(`modeSelector.${source}`)).join(", ") })
    : cursorTitles.join(" | ") || t("explorer.toolbar.noSeqAvailable");

  return (
    <header className="relative shrink-0 border-b border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900">
      <div className="flex items-center gap-2 px-3 py-2">
        <ConnectionSelector />
        {conn?.readOnly && <span title={t("connectionAuth.readOnlyHint")}
          className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
          <Icon name="lock" size={13} />{t("connectionAuth.readOnly")}
        </span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <ToolbarButton label={t("investigations.trace")} icon={<Icon name="search" size={14} />}
            onClick={() => setTool("investigate")} disabled={!conn} />
          <ToolbarButton label={t("investigations.compare")} icon={<Icon name="compare" size={15} />}
            title={t("investigations.compareTitle")} onClick={() => setTool("compare")} disabled={!canCompare} />
          <button type="button" onClick={() => setIsSettingsModalOpen(true, "connections")}
            aria-label={t("explorer.settingsModal.title")} title={t("explorer.settingsModal.title")}
            className="bm-icon-button">
            <Icon name="settings" size={17} />
          </button>
        </div>
      </div>
      {hasSelection && (
        <div className="flex flex-wrap items-center gap-3 border-t border-zinc-200 bg-zinc-50/70 px-3 py-1.5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex min-w-0 flex-1 items-center gap-2 pl-1 text-[13px] font-semibold">
            <Icon name={explorerSelection.kind === "subscription" ? "subscription" : "queue"} size={15}
              className="shrink-0 text-azure-700 dark:text-azure-400" />
            <span className="selectable truncate" title={getDisplayEntity(explorerSelection) ?? undefined}>
              {getDisplayEntity(explorerSelection)}
            </span>
          </div>
          <ModeSelector value={peekMode} onChange={setPeekMode} />
          <label htmlFor={countInputId} className="flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300">
            <span className="max-lg:sr-only">{t("explorer.toolbar.countLabel")}</span>
            <input
              id={countInputId}
              title={t("explorer.toolbar.countLabel")}
              type="number"
              value={peekCount}
              min={1}
              max={5000}
              onChange={(e) => setPeekCount(Math.max(1, Math.min(5000, Math.trunc(Number(e.target.value)) || 1)))}
              className="bm-field w-16 px-2 tabular-nums"
            />
          </label>
          <div className="flex flex-wrap items-center gap-1.5">
            <ToolbarButton
              label={t("explorer.toolbar.browse")}
              icon={<Icon name={browsing ? "loader" : "eye"} size={14} className={browsing ? "animate-spin" : undefined} />}
              primary
              onClick={handleBrowse}
              disabled={busy}
              title={t("explorer.toolbar.browseTitle")}
            />
            {peekMessages.length > 0 && (
              <>
                <ToolbarButton
                  label={t("explorer.toolbar.loadMore")}
                  icon={<Icon name={loadingMore ? "loader" : "chevronDown"} size={14} className={loadingMore ? "animate-spin" : undefined} />}
                  onClick={handleLoadMore}
                  disabled={loadMoreDisabled}
                  title={loadMoreTitle}
                />
                <ToolbarButton
                  label={t("insights.toggle")}
                  icon={<Icon name="chartBar" size={14} />}
                  onClick={() => setIsInsightsPanelOpen(!isInsightsPanelOpen)}
                  title={t("insights.toggleTitle")}
                  active={isInsightsPanelOpen}
                />
              </>
            )}
            <ToolbarButton
              label={t("explorer.toolbar.send")}
              icon={<Icon name="send" size={14} />}
              onClick={() => setIsSendModalOpen(true)}
              disabled={busy || conn?.readOnly}
              title={t(conn?.readOnly ? "connectionAuth.readOnlyHint" : "explorer.toolbar.sendTitle")}
            />
            <MoreActionsDropdown
              readOnly={conn?.readOnly}
              onMove={() => setIsMoveModalOpen(true)}
              onReceive={() => requestOperation("receive")}
              onReplay={() => requestOperation("replay")}
              onRepublish={() => requestOperation("republish")}
              onManageRules={() => setIsSubscriptionRulesModalOpen(true)}
              disabled={busy}
              canReplay={canReplay}
              canRepublish={canRepublish}
              canManageRules={canManageRules}
            />
          </div>
        </div>
      )}

      {tool === "investigate" && <InvestigationModal onClose={() => setTool(null)} />}
      {tool === "compare" && <CompareModal onClose={() => setTool(null)} />}
      {confirmation && actionToConfirm && (
        <ConfirmModal
          title={t(`explorer.toolbar.${actionToConfirm}`)}
          message={confirmation.message}
          connection={conn}
          target={confirmation.entity}
          danger={actionToConfirm === "receive"}
          disabled={busy}
          onConfirm={() => {
            setConfirm(null);
            void confirmation.run().catch(error => setLastBrowseError(String(error)));
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </header>
  );
}
