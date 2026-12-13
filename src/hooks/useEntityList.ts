import { useShallow } from "zustand/react/shallow";
import { useCallback, useEffect, useRef } from "react";
import { useAppStore, selectActiveConnection } from "../store/appStore";
import {
  safeInvoke,
  ListEntitiesResultSchema,
  QueueCountResultSchema,
  SubscriptionCountResultSchema,
  EntityCountsResultSchema,
} from "../schemas/ipc";
import type { z } from "zod";

type ListEntitiesResult = z.infer<typeof ListEntitiesResultSchema>;

// Request IDs stay unique when the explorer remounts during a refresh.
let countRequestSequence = 0;

export function useEntityList() {
  const conn = useAppStore(selectActiveConnection);
  const {
    entities,
    entitiesLoading,
    entitiesError,
    setEntities,
    setEntitiesLoading,
    setEntitiesError,
    batchSetCounts,
    beginCountRefresh,
    finishCountRefresh,
  } = useAppStore(useShallow((state) => ({
    entities: state.entities,
    entitiesLoading: state.entitiesLoading,
    entitiesError: state.entitiesError,
    setEntities: state.setEntities,
    setEntitiesLoading: state.setEntitiesLoading,
    setEntitiesError: state.setEntitiesError,
    batchSetCounts: state.batchSetCounts,
    beginCountRefresh: state.beginCountRefresh,
    finishCountRefresh: state.finishCountRefresh,
  })));

  const generation = useAppStore((state) => state.connectionGeneration);
  const pendingList = useRef<{
    generation: number;
    requestReload: () => void;
    done: Promise<void>;
  } | null>(null);

  const fetchCounts = useCallback(
    (result: ListEntitiesResult, connId: string) => {
      const requestGeneration = useAppStore.getState().connectionGeneration;
      const isStale = () => useAppStore.getState().connectionGeneration !== requestGeneration;
      const requestId = ++countRequestSequence;
      const keys = [...result.queues.map((name) => `queue:${name}`), ...Object.entries(result.topics).flatMap(([topic, subs]) => subs.map((sub) => `subscription:${topic}\0${sub}`))];
      const topicNames = Object.keys(result.topics);
      const totalEntities = result.queues.length + topicNames.length;
      if (totalEntities === 0) return false;
      if (useAppStore.getState().entityCountsLoading > 0) return false;

      beginCountRefresh(requestId, keys);
      void safeInvoke("get_entity_counts", EntityCountsResultSchema, {
        args: { connectionId: connId, queueNames: result.queues, topicNames },
      }).then(
        counts => { if (!isStale()) finishCountRefresh(requestId, keys, counts); },
        error => { if (!isStale()) finishCountRefresh(requestId, keys, String(error)); },
      );

      return true;
    },
    [beginCountRefresh, finishCountRefresh]
  );

  const fetchEntities = useCallback((reloadIfBusy: boolean) => {
    const state = useAppStore.getState();
    const currentConn = selectActiveConnection(state);
    const requestGeneration = state.connectionGeneration;
    if (!currentConn) return Promise.resolve();
    if (pendingList.current?.generation === requestGeneration) {
      if (reloadIfBusy) pendingList.current.requestReload();
      return pendingList.current.done;
    }

    let reloadRequested = false;
    const isCurrent = () => useAppStore.getState().connectionGeneration === requestGeneration;
    const readLatest = async () => {
      do {
        reloadRequested = false;
        try {
          const result = await safeInvoke("list_entities", ListEntitiesResultSchema, {
            args: { connectionId: currentConn.id },
          });
          if (isCurrent() && !reloadRequested) {
            setEntities(result);
            fetchCounts(result, currentConn.id);
          }
        } catch (err) {
          if (isCurrent() && !reloadRequested) setEntitiesError(String(err));
        }
      } while (reloadRequested && isCurrent());
      if (pendingList.current?.generation === requestGeneration) pendingList.current = null;
      if (isCurrent()) setEntitiesLoading(false);
    };

    const done = readLatest();
    pendingList.current = {
      generation: requestGeneration,
      requestReload: () => { reloadRequested = true; },
      done,
    };
    setEntitiesLoading(true);
    setEntitiesError(null);
    return done;
  }, [setEntities, setEntitiesLoading, setEntitiesError, fetchCounts]);

  useEffect(() => {
    void fetchEntities(false);
  }, [conn?.id, generation, fetchEntities]);

  const refreshEntities = useCallback(() => fetchEntities(true), [fetchEntities]);

  const refreshAllCounts = useCallback(() => {
    const state = useAppStore.getState();
    const connId = selectActiveConnection(state)?.id;
    if (!connId || !state.entities) return false;

    return fetchCounts(state.entities, connId);
  }, [fetchCounts]);

  type RefreshTarget =
    | { type: "queue"; name: string }
    | { type: "subscription"; topicName: string; subscriptionName: string };

  const refreshEntityCount = useCallback(async (target: RefreshTarget) => {
    const state = useAppStore.getState();
    const connId = selectActiveConnection(state)?.id;
    if (!connId) return;
    const requestGeneration = state.connectionGeneration;
    const key = target.type === "queue" ? `queue:${target.name}` : `subscription:${target.topicName}\0${target.subscriptionName}`;
    const requestId = ++countRequestSequence;
    state.setCountRefresh(key, { ...state.countRefresh[key], requestId });
    const isCurrent = () => useAppStore.getState().connectionGeneration === requestGeneration && useAppStore.getState().countRefresh[key]?.requestId === requestId;

    try {
      if (target.type === "queue") {
        const r = await safeInvoke("get_queue_count", QueueCountResultSchema, {
          args: { connectionId: connId, queueName: target.name },
        });
        if (!isCurrent()) return;
        batchSetCounts([{ name: r.name, active: r.active, dlq: r.dlq }], []);
      } else {
        const r = await safeInvoke("get_subscription_count", SubscriptionCountResultSchema, {
          args: { connectionId: connId, topicName: target.topicName, subscriptionName: target.subscriptionName },
        });
        if (!isCurrent()) return;
        batchSetCounts([], [{ topic: r.topic, subscription: r.subscription, active: r.active, dlq: r.dlq }]);
      }
      if (isCurrent()) state.setCountRefresh(key, { requestId, updatedAt: new Date().toISOString() });
    } catch (err) {
      if (isCurrent()) state.setCountRefresh(key, { requestId, updatedAt: useAppStore.getState().countRefresh[key]?.updatedAt, error: String(err) });
      console.warn("[refreshEntityCount] failed:", err);
    }
  }, [batchSetCounts]);

  return { entities, entitiesLoading, entitiesError, refreshEntities, refreshEntityCount, refreshAllCounts };
}
