import type { StateCreator } from "zustand";
import type { AppState } from "./appStore";
import type { z } from "zod";
import type { EntityCountsResultSchema } from "../schemas/ipc";

/** Internal key separator for subscription store entries: "topic\0subscription". */
export const SUBSCRIPTION_KEY_SEP = "\0";

type Counts = z.infer<typeof EntityCountsResultSchema>;

export interface CountSlice {
  // Message counts per entity (loaded progressively in parallel after entity list)
  queueCounts: Record<string, { active: number; dlq: number }>;
  subscriptionCounts: Record<string, { active: number; dlq: number }>;
  entityCountsLoading: number; // number of in-flight per-entity count requests
  countRefresh: Record<string, { requestId: number; updatedAt?: string; error?: string }>;

  setCountRefresh: (key: string, status: { requestId: number; updatedAt?: string; error?: string }) => void;
  batchSetCounts: (
    queues: { name: string; active: number; dlq: number }[],
    subscriptions: { topic: string; subscription: string; active: number; dlq: number }[]
  ) => void;
  clearEntityCounts: () => void;
  incrementCountsLoading: (n?: number) => void;
  decrementCountsLoading: () => void;
  beginCountRefresh: (requestId: number, keys: string[]) => void;
  finishCountRefresh: (requestId: number, keys: string[], counts: Counts | string) => void;
}

function applyCounts(state: CountSlice, queues: Counts["queues"], subscriptions: Counts["subscriptions"]) {
  for (const q of queues) {
    const existing = state.queueCounts[q.name];
    if (!existing || existing.active !== q.active || existing.dlq !== q.dlq) {
      state.queueCounts[q.name] = { active: q.active, dlq: q.dlq };
    }
  }
  for (const s of subscriptions) {
    const key = `${s.topic}${SUBSCRIPTION_KEY_SEP}${s.subscription}`;
    const existing = state.subscriptionCounts[key];
    if (!existing || existing.active !== s.active || existing.dlq !== s.dlq) {
      state.subscriptionCounts[key] = { active: s.active, dlq: s.dlq };
    }
  }
}

export const createCountSlice: StateCreator<AppState, [["zustand/immer", never]], [], CountSlice> = (set) => ({
  queueCounts: {},
  subscriptionCounts: {},
  entityCountsLoading: 0,
  countRefresh: {},
  setCountRefresh: (key, status) => set((state) => { state.countRefresh[key] = status; }),

  clearEntityCounts: () =>
    set((state) => {
      state.queueCounts = {};
      state.subscriptionCounts = {};
      state.entityCountsLoading = 0;
    }),

  incrementCountsLoading: (n = 1) =>
    set((state) => {
      state.entityCountsLoading += n;
    }),

  decrementCountsLoading: () =>
    set((state) => {
      state.entityCountsLoading = Math.max(0, state.entityCountsLoading - 1);
    }),

  batchSetCounts: (queues, subscriptions) => set(state => applyCounts(state, queues, subscriptions)),

  beginCountRefresh: (requestId, keys) => set(state => {
    state.entityCountsLoading++;
    for (const key of keys) state.countRefresh[key] = { ...state.countRefresh[key], requestId };
  }),

  finishCountRefresh: (requestId, keys, counts) => set(state => {
    state.entityCountsLoading = Math.max(0, state.entityCountsLoading - 1);
    const pending = new Set(keys.filter(key => state.countRefresh[key]?.requestId === requestId));
    const errors = new Map<string, string>();
    if (typeof counts !== "string") {
      const updatedAt = new Date().toISOString();
      const accept = (key: string) => {
        if (!pending.delete(key)) return false;
        state.countRefresh[key] = { requestId, updatedAt };
        return true;
      };
      applyCounts(state,
        counts.queues.filter(q => accept(`queue:${q.name}`)),
        counts.subscriptions.filter(s => accept(`subscription:${s.topic}${SUBSCRIPTION_KEY_SEP}${s.subscription}`)));
      for (const failure of counts.errors) errors.set(`${failure.kind}:${failure.name}`, failure.error);
    }
    // A later page can fail after earlier subscriptions were read successfully.
    for (const key of pending) {
      const target = key.startsWith("queue:") ? key : `topic:${key.slice("subscription:".length).split(SUBSCRIPTION_KEY_SEP)[0]}`;
      const error = typeof counts === "string" ? counts : errors.get(target) ?? "Missing count in broker response";
      state.countRefresh[key] = { ...state.countRefresh[key], error };
    }
  }),
});
