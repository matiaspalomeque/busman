import type { StateCreator } from "zustand";
import type { AppState } from "./appStore";
import type { EventLogEntry } from "../types";
import type { OperationCounts, OperationOutcome } from "../schemas/operation";
import { logHandledError } from "../utils/logging";
import { observeReplayReturns } from "./messageSlice";
import { JOURNAL_MAX_ENTRIES, loadOperationJournal, retainJournalEntries } from "./operationJournal";

export interface JournalSlice {
  eventLog: EventLogEntry[];
  clearEventLog: () => void;
  journalError: string | null;
  reconcileOperation: (id: string) => void;
  recordOperationCheckpoint: (id: string, counts: OperationCounts) => void;
  recordOperationOutcome: (id: string, outcome: OperationOutcome) => void;
  recordOperationScope: (id: string, scope: NonNullable<EventLogEntry["scope"]>) => void;
  addEventLogEntry: (entry: EventLogEntry) => void;
  updateEventLogEntry: (id: string, status: "success" | "error" | "stopped" | "unknown", errorMessage?: string) => void;
}

const initialJournal = loadOperationJournal();

export const createJournalSlice: StateCreator<AppState, [["zustand/immer", never]], [], JournalSlice> = (set) => ({
  eventLog: initialJournal.entries,
  journalError: initialJournal.error,
  clearEventLog: () => set((state) => {
    if (state.isRunning || state.eventLog.some((entry) => entry.status === "running" || (entry.status === "unknown" && !entry.reconciledAt))) return;
    state.eventLog = [];
  }),
  reconcileOperation: (id) => set((state) => {
    const entry = state.eventLog.find((entry) => entry.id === id);
    if (entry?.status === "unknown") entry.reconciledAt = new Date().toISOString();
  }),
  recordOperationCheckpoint: (id, counts) => set((state) => {
    const entry = state.eventLog.find((entry) => entry.id === id);
    if (entry) entry.checkpoint = { at: new Date().toISOString(), counts };
  }),
  recordOperationOutcome: (id, outcome) => set((state) => {
    const entry = state.eventLog.find((entry) => entry.id === id);
    if (entry) { entry.outcome = outcome; entry.status = outcome.status; }
    observeReplayReturns(state, state.peekMessages);
  }),
  recordOperationScope: (id, scope) => set((state) => {
    const entry = state.eventLog.find((entry) => entry.id === id);
    if (entry) entry.scope = scope;
  }),

  addEventLogEntry: (entry) =>
    set((state) => {
      state.eventLog.unshift(entry);
      if (state.eventLog.length > JOURNAL_MAX_ENTRIES) {
        state.eventLog = retainJournalEntries(state.eventLog);
      }
    }),

  updateEventLogEntry: (id, status, errorMessage) =>
    set((state) => {
      const entry = state.eventLog.find((e) => e.id === id);
      if (entry) {
        entry.status = status;
        if (status === "success") observeReplayReturns(state, state.peekMessages);
        if (errorMessage) entry.errorMessage = errorMessage;
        if (status === "error") {
          logHandledError(`Operation failed: ${entry.operation}`, errorMessage ?? "Unknown error", {
            eventLogId: id,
            namespace: entry.namespace,
            entity: entry.entity,
            entityType: entry.entityType,
            operation: entry.operation,
            time: entry.time,
          });
        }
      }
    }),
});
