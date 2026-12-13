import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { z } from "zod";
import { PeekResultSchema, safeInvoke } from "../schemas/ipc";
import { selectActiveConnection, useAppStore } from "../store/appStore";
import type { PeekedMessage } from "../types";
import { executeOperation } from "../utils/executeOperation";
import { messageOperationKey } from "../utils/messageOperation";
import { peekArgv } from "../utils/peekArgv";
import { recoveryCandidates, type RecoveryCandidate, type RecoveryParams } from "../utils/recoveryCampaign";
import { useScript } from "./useScript";

type Stage = "select" | "preview" | "trial" | "continue" | "remainder" | "done";

export function useRecoveryCampaign(messages: PeekedMessage[]) {
  // Pin the loaded selection. A refresh or filter edit cannot expand the plan.
  const [context] = useState(() => {
    const state = useAppStore.getState();
    const selection = state.explorerSelection;
    return {
      connection: selectActiveConnection(state), selection, generation: state.connectionGeneration,
      candidates: recoveryCandidates(messages),
      subscriptions: selection.kind === "subscription" ? state.entities?.topics[selection.topicName] : undefined,
    };
  });
  const { connection, selection } = context;
  const { runOperation, stop, isRunning } = useScript();
  const [stage, setStage] = useState<Stage>("select");
  const [runIds, setRunIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [scanBudget, setScanBudget] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState<number | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const submitted = useRef(false);
  const { eventLog, progress, activeRuns, currentSelection, generation, activeConnection } = useAppStore(useShallow((state) => ({
    eventLog: state.eventLog, progress: state.progress, activeRuns: state.activeOperationRuns,
    currentSelection: state.explorerSelection, generation: state.connectionGeneration, activeConnection: selectActiveConnection(state),
  })));
  const running = stage === "trial" || stage === "remainder";
  const lastRun = runIds[runIds.length - 1];
  const activeRun = lastRun ? activeRuns[lastRun] : undefined;
  const changed = !connection || activeConnection?.id !== connection.id || generation !== context.generation
    || currentSelection !== selection || selection.kind === "none" || !!activeConnection.readOnly;
  const needsReview = eventLog.some((entry) => entry.status === "unknown" && !entry.reconciledAt
    && (!entry.scope?.connectionId || entry.scope.connectionId === connection?.id));
  const busy = isRunning || Object.keys(activeRuns).length > 0;
  const canRun = !changed && !busy && !needsReview && !checking && !!scanBudget;

  useEffect(() => {
    if (!connection) return;
    let current = true;
    void safeInvoke("recovery_scan_budget", z.number().int().min(50).max(500), { connectionId: connection.id })
      .then((budget) => { if (current) setScanBudget(budget); })
      .catch((reason) => { if (current) setError(String(reason)); });
    return () => { current = false; };
  }, [connection]);

  const isCurrentSource = () => {
    const state = useAppStore.getState();
    return state.connectionGeneration === context.generation && state.activeConnectionId === connection?.id
      && state.explorerSelection === selection;
  };

  const start = async (cohort: RecoveryCandidate[], trialCount: number, messagesPerSecond: number) => {
    if (!connection || !canRun || !scanBudget || !isCurrentSource()
      || submitted.current || (stage !== "preview" && stage !== "continue")) return;
    const phase = stage === "preview" ? "trial" : "remainder";
    const batch = phase === "trial" ? cohort.slice(0, trialCount) : cohort.slice(trialCount);
    const params: RecoveryParams = {
      connectionId: connection.id, mode: "dlq", phase, scanBudget,
      cohortSize: cohort.length, maxMessages: batch.length, messagesPerSecond,
      ...(selection.kind === "queue" ? { queueName: selection.queueName, destQueue: selection.queueName }
        : { topicName: selection.topicName, subscriptionName: selection.subscriptionName, destTopic: selection.topicName }),
      targets: batch.map(({ sequenceNumber, messageId, sessionId, state }) => ({
        sequenceNumber, messageId: messageId ?? undefined, sessionId: sessionId ?? undefined, state: state ?? undefined,
      })),
    };

    const runId = crypto.randomUUID();
    submitted.current = true;
    setRunIds((ids) => [...ids, runId]);
    setStage(phase);
    setChecked(null);
    setCheckError(null);
    setError(null);
    try {
      const result = await executeOperation(runOperation, "recover_dlq", params, { runId });
      const store = useAppStore.getState();
      const outcome = store.eventLog.find((entry) => entry.id === runId)?.outcome;
      const counts = outcome?.counts;
      // The worker replays serially and stops on the first failure. Only this
      // acknowledged prefix can be retired from the original grid.
      if (isCurrentSource() && counts && counts.settled > 0 && counts.settled <= batch.length && counts.settled <= counts.sent) {
        store.removeRecoveredMessages(new Set(batch.slice(0, counts.settled).map((message) => messageOperationKey(message)!)));
      }
      const complete = result.exitCode === 0 && outcome?.status === "success" && counts
        && counts.sent === batch.length && counts.settled === batch.length
        && !counts.sendUnconfirmed && !counts.settlementUnconfirmed;
      setStage(complete && phase === "trial" && trialCount < cohort.length ? "continue" : "done");
      if (!complete) setError(result.errorMessage ?? null);
    } catch (reason) {
      setStage("done");
      setError(String(reason));
    } finally {
      submitted.current = false;
    }
  };

  const checkReturns = async () => {
    if (!connection || !scanBudget || changed || busy || checking) return;
    setChecking(true);
    setChecked(null);
    setCheckError(null);
    try {
      const result = await safeInvoke("peek_messages", PeekResultSchema, {
        args: { argv: peekArgv(selection, scanBudget, "dlq"), connectionId: connection.id, runId: crypto.randomUUID() },
      });
      if (!isCurrentSource()) return;
      useAppStore.getState().recordReplayReturns(result.messages);
      setChecked(result.messages.length);
    } catch (reason) {
      setCheckError(String(reason));
    } finally {
      setChecking(false);
    }
  };

  const entries = runIds.map((id) => eventLog.find((entry) => entry.id === id));
  const totals = { sent: 0, settled: 0, returned: 0 };
  entries.forEach((entry) => {
    const counts = entry?.outcome?.counts ?? (entry?.id === lastRun && running ? progress?.counts : entry?.checkpoint?.counts);
    totals.sent += counts?.sent ?? 0;
    totals.settled += counts?.settled ?? 0;
    totals.returned += entry?.replayReturns?.length ?? 0;
  });
  return {
    ...context, stage, setStage, running, busy, activeRun, totals, latest: entries[entries.length - 1], error, scanBudget, changed,
    needsReview, canRun, checking, checked, checkError, checkReturns, start, stop: () => stop(lastRun),
  };
}
