import { useEffect, useRef, useState } from "react";
import { useAppStore } from "../store/appStore";
import type { ReadTask } from "../utils/investigation";

export function useInvestigation<T>(onClose: () => void) {
  const connections = useAppStore((s) => s.connections);
  const generation = useAppStore((s) => s.connectionGeneration);
  const activeId = useAppStore((s) => s.activeConnectionId);
  const scope = useRef({ connections, generation, activeId }).current;
  const stale = scope.connections !== connections || scope.generation !== generation || scope.activeId !== activeId;
  const request = useRef<AbortController | null>(null);
  const [report, setReport] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    // An edit to either profile can replace the namespace without changing its id.
    const unsubscribe = useAppStore.subscribe((state) => {
      if (state.connections !== scope.connections || state.connectionGeneration !== scope.generation ||
        state.activeConnectionId !== scope.activeId) request.current?.abort();
    });
    return () => { unsubscribe(); request.current?.abort(); };
  }, [scope]);

  useEffect(() => { if (stale) onClose(); }, [stale, onClose]);

  const reset = () => {
    setReport(null);
    setError("");
    setStopped(false);
  };

  const start = async (task: ReadTask<T>) => {
    if (request.current || stale) return;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    reset();
    setRunning(true);
    try {
      await task(signal, (result) => { if (!signal.aborted) setReport(result); });
    } catch (reason) {
      if (!signal.aborted) setError(String(reason));
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setRunning(false);
      }
    }
  };

  const stop = () => {
    request.current?.abort();
    request.current = null;
    setRunning(false);
    setStopped(true);
  };
  return { report, error, running, stopped, start, stop, reset, stale, connections, activeId };
}
