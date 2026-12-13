import type { OperationCounts, OperationOutcome } from "../schemas/operation";
export interface Connection {
  id: string;
  name: string;
  connectionString: string;
  authMode?: "sas" | "azureCli";
  readOnly?: boolean;
  env: Record<string, string>;
  environment?: string;
  environmentColor?: string;
}

export interface ConnectionsConfig {
  connections: Connection[];
  activeConnectionId: string | null;
}

export type QueueMode = "normal" | "dlq" | "both";
export type PeekSource = Exclude<QueueMode, "both">;

export interface OutputLine {
  id: string;
  text: string;
  isStderr: boolean;
  elapsedMs: number;
}

export interface ProgressUpdate {
  counts?: OperationCounts | null;
  text: string;
  elapsedMs: number;
}

export interface PeekedMessage {
  messageId: string | null;
  sequenceNumber?: string | null;
  sessionId?: string | null;
  state?: string | null;
  deliveryCount?: number | null;
  lockedUntilUtc?: string | null;
  sourceSubQueue?: "active" | "deadLetter" | "transferDeadLetter" | null;
  body: unknown;
  bodyEncoding?: "utf8" | "base64";
  /** The worker supplied the original JSON text in body. */
  bodyIsJson?: boolean;
  subject: string | null;
  contentType: string | null;
  correlationId: string | null;
  partitionKey: string | null;
  traceParent: string | null;
  applicationProperties: Record<string, unknown> | null;
  enqueuedTimeUtc: string | null;
  expiresAtUtc: string | null;
  deadLetterReason?: string | null;
  deadLetterErrorDescription?: string | null;
  _source: string;
}

// Tauri event payload types (shared between hooks and components)
export interface ScriptOutputEvent {
  line: string;
  isStderr: boolean;
  elapsedMs: number;
}

export interface ScriptProgressEvent {
  counts?: OperationCounts | null;
  heartbeat?: boolean;
  text: string;
  elapsedMs: number;
}

export interface ScriptDoneEvent {
  errorMessage?: string;
  result?: unknown;
  exitCode: number;
  elapsedMs: number;
}

export type NavPage =
  | "connections"
  | "peek"
  | "search"
  | "move"
  | "empty"
  | "send";

export interface SendMessageDraft {
  body: string;
  bodyEncoding?: "utf8" | "base64";
  contentType?: string;
  subject?: string;
  correlationId?: string;
  sessionId?: string;
  applicationProperties?: Record<string, unknown>;
}

// Entity properties (inferred from Zod schemas in ipc.ts)
import type { z } from "zod";
import type {
  JsonPrimitiveMapSchema,
  ListSubscriptionRulesResultSchema,
  ManageSubscriptionRuleSchema,
  QueuePropertiesSchema,
  SubscriptionRuleActionSchema,
  SubscriptionRuleFilterSchema,
  SubscriptionRuleSchema,
  SubscriptionPropertiesSchema,
} from "../schemas/ipc";

export type JsonPrimitiveMap = z.infer<typeof JsonPrimitiveMapSchema>;
export type SubscriptionRuleAction = z.infer<typeof SubscriptionRuleActionSchema>;
export type SubscriptionRuleFilter = z.infer<typeof SubscriptionRuleFilterSchema>;
export type SubscriptionRule = z.infer<typeof SubscriptionRuleSchema>;
export type ListSubscriptionRulesResult = z.infer<typeof ListSubscriptionRulesResultSchema>;
export type ManageSubscriptionRule = z.infer<typeof ManageSubscriptionRuleSchema>;
export type QueueProperties = z.infer<typeof QueuePropertiesSchema>;
export type SubscriptionProperties = z.infer<typeof SubscriptionPropertiesSchema>;

export type EntityProperties =
  | { kind: "queue"; data: QueueProperties }
  | { kind: "subscription"; data: SubscriptionProperties };

export type ExplorerSelection =
  | {
      kind: "none";
      queueName: null;
      topicName: null;
      subscriptionName: null;
    }
  | {
      kind: "queue";
      queueName: string;
      topicName: null;
      subscriptionName: null;
    }
  | {
      kind: "subscription";
      queueName: null;
      topicName: string;
      subscriptionName: string;
    };

export type RecoveryScope = {
  cohortSize: number;
  maxMessages: number;
  messagesPerSecond: number;
  scanBudget: number;
  phase: "trial" | "remainder";
};

export interface EventLogEntry {
  id: string;
  time: string;
  namespace: string;
  entity: string;
  entityType: "Queue" | "Subscription" | "Topic";
  operation: "Browse" | "Send" | "Receive" | "Replay" | "Republish" | "Move" | "Create" | "Delete" | "DeleteMessage" | "ReplayMessage" | "MoveMessage" | "Recovery";
  status: "running" | "success" | "error" | "stopped" | "unknown";
  scope?: { connectionId: string; mode: string; destination: string; replaySource?: string; messageId?: string; recovery?: RecoveryScope };
  replayReturn?: { observedAt: string; sequenceNumber: string };
  replayReturns?: { observedAt: string; sequenceNumber: string }[];
  outcome?: OperationOutcome;
  checkpoint?: { at: string; counts: OperationCounts };
  reconciledAt?: string;
  errorMessage?: string;
}
