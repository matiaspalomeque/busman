import type { EventLogEntry, ExplorerSelection, PeekedMessage } from "../types";

export const REPLAY_RUN_ID_PROPERTY = "BusmanReplayRunId";

export function replaySourceKey(selection: ExplorerSelection): string | undefined {
  if (selection.kind === "queue") return JSON.stringify(["queue", selection.queueName]);
  if (selection.kind === "subscription") return JSON.stringify(["subscription", selection.topicName, selection.subscriptionName]);
  return undefined;
}

export function findMessageReplay(
  entries: EventLogEntry[], connectionId: string | null, selection: ExplorerSelection, message: PeekedMessage,
): EventLogEntry | undefined {
  if (!isDeadLetterMessage(message)) return undefined;
  const runId = message.applicationProperties?.[REPLAY_RUN_ID_PROPERTY];
  const source = replaySourceKey(selection);
  if (typeof runId !== "string" || !source || !connectionId) return undefined;
  return entries.find((entry) => {
    if (entry.id !== runId || entry.scope?.connectionId !== connectionId || entry.scope.replaySource !== source) return false;
    if (entry.operation === "ReplayMessage") return entry.status === "success";
    // A stopped or partial recovery may already have sent messages. A return
    // is a separate observation, never a reason to change its terminal status.
    return entry.operation === "Recovery" && isStandardDlqMessage(message)
      && (entry.status === "success" || entry.status === "unknown" || (entry.outcome?.counts.sent ?? 0) > 0);
  });
}

export type MessageOperation = Extract<
  EventLogEntry["operation"],
  "DeleteMessage" | "ReplayMessage" | "MoveMessage"
>;

export function messageOperationKey(
  msg: Pick<PeekedMessage, "_source" | "sequenceNumber">
): string | null {
  if (msg.sequenceNumber == null) return null;
  return `${msg._source}\0${msg.sequenceNumber}`;
}

export function isDeadLetterMessage(
  msg: Pick<PeekedMessage, "sourceSubQueue" | "_source">
): boolean {
  if (msg.sourceSubQueue != null) return msg.sourceSubQueue !== "active";
  return msg._source.toLowerCase().startsWith("dead letter");
}

export function isStandardDlqMessage(message: PeekedMessage): boolean {
  return isDeadLetterMessage(message)
    && message.sourceSubQueue !== "transferDeadLetter"
    && !message._source.toLowerCase().startsWith("transfer");
}

export function singleMessageMetadata(message: PeekedMessage) {
  return {
    source: message._source,
    ...(message.messageId != null && { messageId: message.messageId }),
    ...(message.sessionId != null && { sessionId: message.sessionId }),
    ...(message.state != null && { state: message.state }),
    ...(message.sourceSubQueue != null && { sourceSubQueue: message.sourceSubQueue }),
  };
}
