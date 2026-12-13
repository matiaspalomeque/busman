import type { useScript } from "../hooks/useScript";
import { useAppStore, type AppState } from "../store/appStore";
import type { EventLogEntry, ExplorerSelection, PeekedMessage, QueueMode, SendMessageDraft } from "../types";
import { extractNamespace } from "./connection";
import { exitCodeToStatus } from "./exitCode";
import { isDeadLetterMessage, messageOperationKey, replaySourceKey, singleMessageMetadata } from "./messageOperation";
import type { RecoveryParams } from "./recoveryCampaign";
import { isCanonicalSequenceNumber } from "./sequenceNumber";

type Subscription = { topicName: string; subscriptionName: string };
type Source = { queueName: string } | Subscription;
type MessageAction = "replay" | "move" | "delete";
type SingleParams = Source & ReturnType<typeof singleMessageMetadata> & {
  action: MessageAction;
  sequenceNumber: string;
  scanBudget: number;
  isDlq: boolean;
  destQueue?: string;
  destTopic?: string;
};
export type SendPayload = SendMessageDraft & { messageId: string; scheduledEnqueueTimeUtc?: string };
type Operations = {
  empty_messages: Source & { mode: QueueMode };
  move_messages: ({ sourceQueue: string } | Subscription) & { destQueue: string; mode: QueueMode };
  republish_subscription_dlq: Subscription;
  single_message_action: SingleParams;
  recover_dlq: RecoveryParams;
  send_message: { entityName: string; entityKind: "queue" | "topic"; message: SendPayload; deadlineUnixMs: number };
};
export type OperationCommand = keyof Operations | "peek_messages";
type Run = ReturnType<typeof useScript>["runOperation"];
type OperationOptions = { runId: string; scope?: "atomic" | "bulk" };
type Request = { [K in keyof Operations]: [command: K, params: Operations[K] & { connectionId: string }, options: OperationOptions] }[keyof Operations];

// The transport also accepts read requests and operations with no destination.
export type OperationArguments = Partial<Subscription & {
  connectionId: string; queueName: string; queue: string; isDlq: boolean; mode: QueueMode; runId: string;
  action: string; sourceQueue: string; sequenceNumber: string; destQueue: string; destTopic: string;
} & Operations["send_message"] & Omit<RecoveryParams, "mode">>;

export function checkOperation(state: AppState, command: OperationCommand, params: OperationArguments, { scope = "bulk", runId }: OperationOptions) {
  const runs = Object.values(state.activeOperationRuns);
  if (command !== "peek_messages") {
    if (state.connections.find(c => c.id === params.connectionId)?.readOnly) throw new Error("Read-only connection");
    if (runs.some(run => run.phase === "unknown")) {
      throw new Error("A worker operation has an unknown outcome. Stop it and wait for confirmation before starting conflicting work.");
    }
    if (state.eventLog.some(entry => entry.status === "unknown" && !entry.reconciledAt &&
      (!entry.scope?.connectionId || entry.scope.connectionId === params.connectionId))) {
      throw new Error("An earlier operation has an unknown outcome. Check its source and destination, then mark it reviewed in Event Log before retrying.");
    }
  }
  if (state.isRunning) throw new Error("An operation is already running");
  if (scope === "bulk" && (Object.keys(state.pendingMessageOperations).length || runs.length)) {
    throw new Error("Wait for message operations to finish before starting a bulk operation");
  }
  const target = scope === "atomic" && params.sequenceNumber != null
    ? JSON.stringify([params.connectionId, params.queueName, params.topicName, params.subscriptionName, params.isDlq, params.sequenceNumber]) : undefined;
  if (state.activeOperationRuns[runId] || (target && runs.some(run => run.target === target))) {
    throw new Error("An operation on this message is already running");
  }
  return target;
}

export function describeOperation(command: OperationCommand, p: OperationArguments) {
  const republish = command === "republish_subscription_dlq";
  const recovery = command === "recover_dlq";
  const single = command === "single_message_action";
  const replay = command === "move_messages" && p.mode === "dlq" && p.sourceQueue != null && p.sourceQueue.toLowerCase() === p.destQueue?.toLowerCase();
  const destination = (republish ? p.topicName : p.destQueue ?? p.destTopic ?? p.entityName) ?? "";
  const source = p.topicName ? `${p.topicName}/${p.subscriptionName}` : p.queueName ?? p.sourceQueue ?? p.entityName ?? "";
  const operation: EventLogEntry["operation"] = republish ? "Republish" : recovery ? "Recovery"
    : single ? (p.action === "delete" ? "DeleteMessage" : p.action === "move" ? "MoveMessage" : "ReplayMessage")
    : command === "move_messages" ? (replay ? "Replay" : "Move")
    : command === "empty_messages" ? "Receive" : command === "send_message" ? "Send" : "Browse";
  const entityType: EventLogEntry["entityType"] = p.entityKind === "topic" ? "Topic" : p.topicName ? "Subscription" : "Queue";
  const scope: NonNullable<EventLogEntry["scope"]> = {
    connectionId: p.connectionId ?? "",
    mode: republish || p.isDlq || recovery ? "dlq" : p.mode ?? "normal",
    destination,
  };
  if (p.message) scope.messageId = p.message.messageId;
  if (operation === "ReplayMessage" || recovery) {
    scope.replaySource = p.queueName ? replaySourceKey({ kind: "queue", queueName: p.queueName, topicName: null, subscriptionName: null })
      : p.topicName && p.subscriptionName ? replaySourceKey({ kind: "subscription", topicName: p.topicName, subscriptionName: p.subscriptionName, queueName: null }) : undefined;
  }
  if (recovery && p.phase && p.cohortSize && p.maxMessages && p.messagesPerSecond && p.scanBudget) {
    const { phase, cohortSize, maxMessages, messagesPerSecond, scanBudget } = p;
    scope.recovery = { phase, cohortSize, maxMessages, messagesPerSecond, scanBudget };
  }
  const entity = source + (single ? ` #${p.sequenceNumber}` : "") +
    (operation === "Move" || operation === "MoveMessage" ? ` → ${destination}` : "");
  return { operation, entity, entityType, scope };
}

export async function executeOperation(run: Run, ...[command, params, options]: Request) {
  const state = useAppStore.getState();
  const conn = state.connections.find(c => c.id === params.connectionId);
  if (!conn || state.activeConnectionId !== conn.id) throw new Error("Connection changed before dispatch");
  checkOperation(state, command, params, options);
  const { runId } = options;
  const description = describeOperation(command, params);
  state.addEventLogEntry({
    id: runId, time: new Date().toISOString(), namespace: extractNamespace(conn.connectionString),
    ...description, status: "running",
  });
  try {
    const result = await run(command, params, options);
    state.updateEventLogEntry(runId, exitCodeToStatus(result.exitCode), result.errorMessage);
    return result;
  } catch (error) {
    state.updateEventLogEntry(runId, "error", String(error));
    throw error;
  }
}

export async function executeSingleMessage(run: Run, msg: PeekedMessage, selection: ExplorerSelection, action: MessageAction, scanBudget: number, destination?: string) {
  const state = useAppStore.getState();
  const key = messageOperationKey(msg);
  const connectionId = state.activeConnectionId;
  if (!key || !isCanonicalSequenceNumber(msg.sequenceNumber) || !connectionId || selection.kind === "none" || state.pendingMessageOperations[key]) {
    throw new Error("Message unavailable");
  }
  const runId = crypto.randomUUID();
  const params = {
    ...singleMessageMetadata(msg), action, scanBudget, sequenceNumber: msg.sequenceNumber, isDlq: isDeadLetterMessage(msg), connectionId,
    ...(selection.kind === "queue" ? { queueName: selection.queueName } : { topicName: selection.topicName, subscriptionName: selection.subscriptionName }),
    ...(action === "move" ? { destQueue: destination } : action === "delete" ? {}
      : selection.kind === "queue" ? { destQueue: selection.queueName } : { destTopic: selection.topicName }),
  };
  const operation = action === "delete" ? "DeleteMessage" : action === "move" ? "MoveMessage" : "ReplayMessage";
  state.startMessageOperation(key, { runId, operation, startedAt: new Date().toISOString() });
  try {
    const result = await executeOperation(run, "single_message_action", params, { scope: "atomic", runId });
    if (result.exitCode === 0 && result.contextCurrent !== false && useAppStore.getState().connectionGeneration === state.connectionGeneration) {
      state.removePeekedMessageByKey(key);
    }
    return result;
  } finally {
    state.finishMessageOperation(key, runId);
  }
}
