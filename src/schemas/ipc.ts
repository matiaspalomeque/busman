import { z } from "zod";
import { base64ByteLength } from "../utils/base64";
import { invoke } from "@tauri-apps/api/core";
import { logHandledError } from "../utils/logging";
import { normalizeSequenceNumber } from "../utils/sequenceNumber";
import {
  MAX_SESSION_STATE_BYTES,
  sessionStateBase64ByteLength,
} from "../utils/sessionState";

// ─── IPC response schemas ───────────────────────────────────────────────────

function summarizeIpcResponse(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) {
    return { type: "array", length: value.length };
  }
  if (value !== null && typeof value === "object") {
    return { type: "object", keys: Object.keys(value).slice(0, 25) };
  }
  return { type: value === null ? "null" : typeof value };
}

export const SequenceNumberSchema = z.union([z.string(), z.number()]).transform((value, context) => {
  try {
    return normalizeSequenceNumber(value);
  } catch (error) {
    context.addIssue({
      code: "custom",
      message: error instanceof Error ? error.message : "Invalid sequence number",
    });
    return z.NEVER;
  }
});

export const PeekedMessageSchema = z.object({
  messageId: z.string().nullable(),
  sequenceNumber: SequenceNumberSchema.nullable().optional(),
  sessionId: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  deliveryCount: z.number().nullable().optional(),
  lockedUntilUtc: z.string().nullable().optional(),
  sourceSubQueue: z.enum(["active", "deadLetter", "transferDeadLetter"]).nullable().optional(),
  body: z.unknown(),
  bodyEncoding: z.enum(["utf8", "base64"]).optional(),
  bodyIsJson: z.boolean().optional(),
  subject: z.string().nullable(),
  contentType: z.string().nullable(),
  correlationId: z.string().nullable(),
  partitionKey: z.string().nullable(),
  traceParent: z.string().nullable(),
  applicationProperties: z.record(z.string(), z.unknown()).nullable(),
  enqueuedTimeUtc: z.string().nullable(),
  expiresAtUtc: z.string().nullable(),
  deadLetterReason: z.string().nullable().optional(),
  deadLetterErrorDescription: z.string().nullable().optional(),
  _source: z.string(),
}).refine(message => message.bodyEncoding !== "base64" ||
  (!message.bodyIsJson && typeof message.body === "string" && base64ByteLength(message.body) !== null),
  "Invalid binary message body");

export const PeekResultSchema = z.object({
  messages: z.array(PeekedMessageSchema),
  truncatedSources: z.array(z.enum(["normal", "dlq"])).optional(),
});

export const SessionStateResultSchema = z
  .object({
    encoding: z.literal("base64"),
    stateBase64: z.string().refine((value) => sessionStateBase64ByteLength(value) !== null, {
      message: "Session state must be bounded canonical standard base64",
    }),
    byteLength: z.number().int().nonnegative().max(MAX_SESSION_STATE_BYTES),
    hasState: z.boolean(),
  })
  .superRefine((value, context) => {
    const decodedLength = sessionStateBase64ByteLength(value.stateBase64);
    if (decodedLength !== value.byteLength) {
      context.addIssue({
        code: "custom",
        path: ["byteLength"],
        message: "Session state byteLength does not match stateBase64",
      });
    }
    if (!value.hasState && (value.stateBase64 !== "" || value.byteLength !== 0)) {
      context.addIssue({
        code: "custom",
        path: ["hasState"],
        message: "Cleared session state must have an empty payload",
      });
    }
  });

export const ListEntitiesResultSchema = z.object({
  queues: z.array(z.string()),
  topics: z.record(z.string(), z.array(z.string())),
});

export const QueueCountResultSchema = z.object({
  name: z.string(),
  active: z.number(),
  dlq: z.number(),
});

export const SubscriptionCountResultSchema = z.object({
  topic: z.string(),
  subscription: z.string(),
  active: z.number(),
  dlq: z.number(),
});

export const EntityCountsResultSchema = z.object({
  queues: z.array(QueueCountResultSchema),
  subscriptions: z.array(SubscriptionCountResultSchema),
  errors: z.array(z.object({
    kind: z.enum(["queue", "topic"]),
    name: z.string(),
    error: z.string(),
  })),
});

const JsonPrimitiveSchema = z.union([z.string(), z.number(), z.boolean()]);

export const JsonPrimitiveMapSchema = z.record(z.string(), JsonPrimitiveSchema);

export const SubscriptionRuleActionSchema = z.object({
  expression: z.string(),
  parameters: JsonPrimitiveMapSchema.default({}),
});

export const SubscriptionRuleFilterSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("sql"),
    expression: z.string(),
    parameters: JsonPrimitiveMapSchema.default({}),
  }),
  z.object({
    kind: z.literal("correlation"),
    contentType: z.string().nullable(),
    correlationId: z.string().nullable(),
    messageId: z.string().nullable(),
    replyTo: z.string().nullable(),
    replyToSessionId: z.string().nullable(),
    sessionId: z.string().nullable(),
    subject: z.string().nullable(),
    to: z.string().nullable(),
    applicationProperties: JsonPrimitiveMapSchema.default({}),
  }),
  z.object({
    kind: z.literal("true"),
  }),
  z.object({
    kind: z.literal("false"),
  }),
]);

export const SubscriptionRuleSchema = z.object({
  name: z.string(),
  filter: SubscriptionRuleFilterSchema,
  action: SubscriptionRuleActionSchema.nullable(),
});

export const ListSubscriptionRulesResultSchema = z.object({
  topicName: z.string(),
  subscriptionName: z.string(),
  rules: z.array(SubscriptionRuleSchema),
});

export const ManageSubscriptionRuleSchema = z.object({
  name: z.string().trim().min(1),
  filter: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("sql"),
      expression: z.string().trim().min(1),
      parameters: JsonPrimitiveMapSchema.default({}),
    }),
    z.object({
      kind: z.literal("correlation"),
      contentType: z.string().nullable(),
      correlationId: z.string().nullable(),
      messageId: z.string().nullable(),
      replyTo: z.string().nullable(),
      replyToSessionId: z.string().nullable(),
      sessionId: z.string().nullable(),
      subject: z.string().nullable(),
      to: z.string().nullable(),
      applicationProperties: JsonPrimitiveMapSchema.default({}),
    }),
    z.object({
      kind: z.literal("true"),
    }),
    z.object({
      kind: z.literal("false"),
    }),
  ]),
  action: z.object({
    expression: z.string().trim().min(1),
    parameters: JsonPrimitiveMapSchema.default({}),
  }).nullable(),
});

// ─── Entity properties schemas ─────────────────────────────────────────────

export const QueuePropertiesSchema = z.object({
  name: z.string(),
  lockDuration: z.string().nullable(),
  maxSizeInMegabytes: z.number().nullable(),
  requiresDuplicateDetection: z.boolean().nullable(),
  duplicateDetectionHistoryTimeWindow: z.string().nullable().optional(),
  requiresSession: z.boolean().nullable(),
  defaultMessageTimeToLive: z.string().nullable(),
  deadLetteringOnMessageExpiration: z.boolean().nullable(),
  maxDeliveryCount: z.number().nullable(),
  enablePartitioning: z.boolean().nullable(),
  enableBatchedOperations: z.boolean().nullable(),
  status: z.string().nullable(),
  autoDeleteOnIdle: z.string().nullable(),
  forwardTo: z.string().nullable(),
  forwardDeadLetteredMessagesTo: z.string().nullable(),
  maxMessageSizeInKilobytes: z.number().nullable(),
  // Runtime
  sizeInBytes: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
  accessedAt: z.string(),
  totalMessageCount: z.number(),
  activeMessageCount: z.number(),
  deadLetterMessageCount: z.number(),
  scheduledMessageCount: z.number(),
  transferMessageCount: z.number(),
  transferDeadLetterMessageCount: z.number(),
});

export const TopicPropertiesSchema = QueuePropertiesSchema.pick({
  maxSizeInMegabytes: true, maxMessageSizeInKilobytes: true, requiresDuplicateDetection: true,
  duplicateDetectionHistoryTimeWindow: true, defaultMessageTimeToLive: true,
  enablePartitioning: true, enableBatchedOperations: true, status: true, autoDeleteOnIdle: true,
}).extend({ supportOrdering: z.boolean().nullable() });

export const SubscriptionPropertiesSchema = z.object({
  name: z.string(),
  topicName: z.string(),
  lockDuration: z.string().nullable(),
  requiresSession: z.boolean().nullable(),
  defaultMessageTimeToLive: z.string().nullable(),
  deadLetteringOnMessageExpiration: z.boolean().nullable(),
  enableDeadLetteringOnFilterEvaluationExceptions: z.boolean().nullable(),
  maxDeliveryCount: z.number().nullable(),
  status: z.string().nullable(),
  autoDeleteOnIdle: z.string().nullable(),
  forwardTo: z.string().nullable(),
  forwardDeadLetteredMessagesTo: z.string().nullable(),
  enableBatchedOperations: z.boolean().nullable(),
  // Runtime
  createdAt: z.string(),
  updatedAt: z.string(),
  accessedAt: z.string(),
  totalMessageCount: z.number(),
  activeMessageCount: z.number(),
  deadLetterMessageCount: z.number(),
  transferMessageCount: z.number(),
  transferDeadLetterMessageCount: z.number(),
});

export const ConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  connectionString: z.string(),
  authMode: z.enum(["sas", "azureCli"]).optional(),
  readOnly: z.boolean().optional(),
  env: z.record(z.string(), z.string()).default({}),
  environment: z.string().optional(),
  environmentColor: z.string().optional(),
});

export const ConnectionsConfigSchema = z.object({
  connections: z.array(ConnectionSchema),
  activeConnectionId: z.string().nullable(),
}).refine(
  (config) =>
    config.activeConnectionId === null ||
    config.connections.some((connection) => connection.id === config.activeConnectionId),
  { message: "activeConnectionId must refer to an existing connection" }
);

// ─── Validated invoke ───────────────────────────────────────────────────────

/**
 * Type-safe invoke with runtime validation.
 * Calls the Tauri command and validates the response against the provided zod schema.
 * On validation failure, logs the error and throws a human-readable message.
 */
export async function safeInvoke<T>(
  command: string,
  schema: z.ZodType<T>,
  args?: Record<string, unknown>
): Promise<T> {
  let raw: unknown;
  try {
    raw = args === undefined ? await invoke(command) : await invoke(command, args);
  } catch (error) {
    logHandledError(`Tauri command failed: ${command}`, error, { command, args });
    throw error;
  }

  const result = schema.safeParse(raw);
  if (!result.success) {
    logHandledError(`Tauri command returned invalid response: ${command}`, result.error, {
      command,
      args,
      responseSummary: summarizeIpcResponse(raw),
    });
    console.error(
      `[safeInvoke] ${command}: response validation failed`,
      result.error.issues
    );
    throw new Error(`Invalid response from ${command}`);
  }
  return result.data;
}
