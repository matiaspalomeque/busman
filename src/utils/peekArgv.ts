import type { ExplorerSelection, QueueMode } from "../types";

export type PeekTarget = Exclude<ExplorerSelection, { kind: "none" }>;

/** The worker uses positional arguments, including an empty initial sequence number. */
export function peekArgv(selection: PeekTarget, count: number, mode: QueueMode, start = ""): string[] {
  const entity = selection.kind === "queue"
    ? ["queue", selection.queueName]
    : ["topic", selection.topicName, selection.subscriptionName];
  return [...entity, String(count), mode, start];
}
