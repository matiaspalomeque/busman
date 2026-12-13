import { OperationCountsSchema, OperationOutcomeSchema } from "../schemas/operation";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback } from "react";
import { useAppStore } from "../store/appStore";
import type { ScriptOutputEvent, ScriptProgressEvent, ScriptDoneEvent } from "../types";
import { logHandledError } from "../utils/logging";
import { checkOperation, describeOperation, type OperationArguments, type OperationCommand } from "../utils/executeOperation";
import { exitCodeToStatus } from "../utils/exitCode";

// Inactivity is a loss of observation, never proof that broker work stopped.
export const OPERATION_INACTIVITY_MS = 90_000;

export function useScript() {
  const isRunning = useAppStore((state) => state.isRunning);
  const runOperation = useCallback(async (
    command: OperationCommand,
    params: OperationArguments,
    options?: { scope?: "atomic" | "bulk"; runId?: string },
  ): Promise<{ exitCode: number; errorMessage?: string; result?: unknown; contextCurrent?: boolean }> => {
    const scope = options?.scope ?? "bulk";
    const state = useAppStore.getState();
    const generation = state.connectionGeneration;
    const destructive = command !== "peek_messages";
    const runId = options?.runId ?? params.runId ?? crypto.randomUUID();
    const target = checkOperation(state, command, params, { scope, runId });
    state.startOperationRun(runId, scope, target);
    if (scope === "bulk") { state.clearOutput(); state.setRunning(true, runId, scope); }
    state.recordOperationScope(runId, describeOperation(command, params).scope);
    let lastCheckpointAt = -Infinity;
    let lastStderrLine = "";
    let settled = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let sendTimeout: ReturnType<typeof setTimeout> | undefined;
    const unlisteners: Array<() => void> = [];
    let resolveDone!: (result: ScriptDoneEvent) => void;
    const done = new Promise<ScriptDoneEvent>((resolve) => {
      resolveDone = (result) => { if (!settled) { settled = true; resolve(result); } };
    });
    const observe = () => {
      if (settled) return;
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        const error = "Worker updates stopped. Outcome unknown; conflicting work remains blocked. Try Stop and wait for confirmation.";
        state.setOperationRunPhase(runId, "unknown", error);
        if (scope === "bulk") useAppStore.setState({ operationPhase: "unknown", operationError: error });
        state.appendOutputLine(error, true, 0);
      }, OPERATION_INACTIVITY_MS);
    };
    try {
      // Register sequentially so partial registration failures still release every listener.
      unlisteners.push(await listen<ScriptOutputEvent>(`script-output:${runId}`, (event) => {
        if (settled) return;
        observe();
        state.appendOutputLine(event.payload.line, event.payload.isStderr, event.payload.elapsedMs);
        if (event.payload.isStderr && event.payload.line.trim()) lastStderrLine = event.payload.line.trim();
      }));
      unlisteners.push(await listen<ScriptProgressEvent>(`script-progress:${runId}`, (event) => {
        if (settled) return;
        observe();
        const counts = OperationCountsSchema.safeParse(event.payload.counts);
        if (counts.success && Date.now() - lastCheckpointAt >= 5000) {
          state.recordOperationCheckpoint(runId, counts.data);
          lastCheckpointAt = Date.now();
        }
        if (scope === "bulk" && (counts.success || !event.payload.heartbeat)) state.setProgress({
          text: event.payload.heartbeat ? (useAppStore.getState().progress?.text ?? "") : event.payload.text,
          elapsedMs: event.payload.elapsedMs,
          counts: counts.success ? counts.data : useAppStore.getState().progress?.counts,
        });
      }));
      unlisteners.push(await listen<ScriptDoneEvent>(`script-done:${runId}`, (event) => resolveDone(event.payload)));
      observe();
      if (destructive && useAppStore.getState().connectionGeneration !== generation) {
        throw new Error("Connection changed before dispatch");
      }
      if (command === "send_message" && params.deadlineUnixMs !== undefined) {
        const remaining = params.deadlineUnixMs - Date.now();
        if (remaining <= 0) throw new Error("Send expired before dispatch");
        // The broker deadline is final. Allow the worker to close the sender and
        // client and the host to forward its result before declaring it lost.
        sendTimeout = setTimeout(() => resolveDone({
          exitCode: -2, elapsedMs: 0, errorMessage: "Send acknowledgment did not arrive",
        }), remaining + 15_000);
      }
      // Command response and event are independent terminal acknowledgments.
      // Never await invoke before the event: the IPC response itself may be lost.
      void invoke<ScriptDoneEvent | undefined>(command, { args: { ...params, runId } }).then((result) => {
        if (result && typeof result.exitCode === "number") resolveDone(result);
        else if (command === "send_message" || command === "recover_dlq") {
          resolveDone({ exitCode: -2, elapsedMs: 0, errorMessage: "Missing worker acknowledgment" });
        }
      }).catch((error: unknown) => {
        if (settled) return;
        const message = String(error);
        logHandledError(`Operation command failed: ${command}`, error, { command, runId, scope });
        state.appendOutputLine(`Error: ${message}`, true, 0);
        resolveDone({ exitCode: destructive ? -2 : -1, elapsedMs: 0, errorMessage: message });
      });
      const result = await done;
      if (destructive && (result.result != null ||
        (result.exitCode === 0 && (command === "send_message" || command === "recover_dlq")))) {
        const parsed = OperationOutcomeSchema.safeParse(result.result);
        const counts = parsed.data?.counts;
        const inconsistentSuccess = result.exitCode === 0 && counts && (
          counts.sendUnconfirmed > 0 || counts.settlementUnconfirmed > 0 ||
          (command === "send_message" && (counts.sent !== 1 || counts.settled !== 0)) ||
          (command === "recover_dlq" && (counts.sent !== params.targets?.length || counts.settled !== counts.sent))
        );
        if (!parsed.success || parsed.data.runId !== runId || parsed.data.status !== exitCodeToStatus(result.exitCode) || inconsistentSuccess) {
          const errorMessage = "Invalid operation outcome. Reconcile with the broker before retrying.";
          state.updateEventLogEntry(runId, "unknown", errorMessage);
          return { exitCode: -2, errorMessage };
        }
        state.recordOperationOutcome(runId, parsed.data);
      }
      if (result.exitCode === -2) state.updateEventLogEntry(runId, "unknown", result.errorMessage);
      const current = useAppStore.getState();
      const selection = current.explorerSelection;
      const targetMatches = selection.kind === "queue" ? params.queueName === selection.queueName
        : selection.kind === "subscription" && params.topicName === selection.topicName && params.subscriptionName === selection.subscriptionName;
      const affectedQueueSelected = selection.kind === "queue" &&
        (params.sourceQueue === selection.queueName || params.destQueue === selection.queueName ||
          (params.entityKind === "queue" && params.entityName === selection.queueName));
      if (destructive && current.connectionGeneration === generation && current.activeConnectionId === params.connectionId &&
        (targetMatches || affectedQueueSelected)) current.refreshEntityProperties();
      return {
        ...(scope === "atomic" && (current.connectionGeneration !== generation || ((params.queueName != null || params.topicName != null) && !targetMatches)) ? { contextCurrent: false } : {}),
        exitCode: result.exitCode,
        errorMessage: result.errorMessage ?? (result.exitCode !== 0 && lastStderrLine ? lastStderrLine : undefined),
        ...(result.result != null ? { result: result.result } : {}),
      };
    } catch (error) {
      settled = true;
      logHandledError(`Operation failed before dispatch: ${command}`, error, { command, runId, scope });
      return { exitCode: -1, errorMessage: String(error) };
    } finally {
      clearTimeout(watchdog);
      clearTimeout(sendTimeout);
      unlisteners.forEach((unlisten) => unlisten());
      state.finishOperationRun(runId);
      if (scope === "bulk" && useAppStore.getState().runId === runId) state.setRunning(false);
    }
  }, []);

  const stop = useCallback(async (requestedRunId?: string) => {
    const state = useAppStore.getState();
    const runId = requestedRunId ?? state.runId;
    const run = runId ? state.activeOperationRuns[runId] : undefined;
    if (!runId || !run || run.phase === "stopRequested") return;
    state.setOperationRunPhase(runId, "stopRequested");
    if (state.runId === runId) useAppStore.setState({ operationPhase: "stopRequested", operationError: null });
    try {
      await invoke("stop_current_operation", { runId });
      // Acknowledgment of the terminal operation, not a click on Stop, releases the lock.
    } catch (error) {
      if (!useAppStore.getState().activeOperationRuns[runId]) return;
      logHandledError("Failed to stop current operation", error, { runId });
      state.setOperationRunPhase(runId, "unknown", `Stop failed: ${String(error)}`);
      if (useAppStore.getState().runId === runId) useAppStore.setState({ operationPhase: "unknown", operationError: `Stop failed: ${String(error)}` });
      state.appendOutputLine(`Stop failed: ${String(error)}`, true, 0);
    }
  }, []);
  return { runOperation, isRunning, stop };
}
