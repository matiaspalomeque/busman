import { z } from "zod";
import type { PeekedMessage } from "../types";
import { isDeadLetterMessage } from "./messageOperation";

export const MAX_CONDITIONS = 12;
export const fields = [
  "property", "json", "correlationId", "subject", "sessionId", "deliveryCount", "source",
  "messageId", "sequenceNumber", "contentType", "partitionKey", "state", "traceParent",
  "deadLetterReason", "deadLetterErrorDescription", "enqueuedTimeUtc", "expiresAtUtc",
] as const;
export const operators = ["equals", "contains", "notEquals", "gt", "lt", "exists", "missing"] as const;

export const conditionSchema = z.object({
  field: z.enum(fields),
  operator: z.enum(operators),
  key: z.string(),
  value: z.string(),
});
export type Condition = z.infer<typeof conditionSchema>;

export function validCondition({ field, key, value, operator }: Condition) {
  if ((field === "property" || field === "json") && !key) return false;
  if (field === "source") return operator === "equals" && (value === "dlq" || value === "normal");
  if (operator === "gt" || operator === "lt") return numeric(value) !== undefined;
  return operator !== "contains" || value !== "";
}

export const messageFiltersSchema = z.object({
  messageId: z.string(), deadLetterReason: z.string(), deadLetterErrorDescription: z.string(), body: z.string(),
  advanced: z.object({
    match: z.enum(["all", "any"]),
    conditions: z.array(conditionSchema.refine(validCondition)).max(MAX_CONDITIONS),
  }).optional(),
});

export type MessageFilters = z.infer<typeof messageFiltersSchema>;
export type AdvancedFilter = NonNullable<MessageFilters["advanced"]>;

export const emptyFilters: MessageFilters = { messageId: "", deadLetterReason: "", deadLetterErrorDescription: "", body: "" };

export function exactMessageFilter(field: "deadLetterReason", value: string): MessageFilters {
  return {
    ...emptyFilters,
    advanced: { match: "all", conditions: [
      { field: "source", operator: "equals", key: "", value: "dlq" },
      { field, operator: "equals", key: "", value },
    ] },
  };
}

function numeric(value: string) {
  if (value.length > 128 || !/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value)) return undefined;
  if (/^-?\d+$/.test(value)) return BigInt(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function compare(field: unknown, { operator, value }: Condition): boolean {
  if (operator === "exists") return field !== undefined;
  if (operator === "missing") return field === undefined;
  if (field === undefined || (field !== null && typeof field === "object")) return false;
  const text = String(field);
  if (operator === "equals") return text === value;
  if (operator === "notEquals") return text !== value;
  if (operator === "contains") return text.toLowerCase().includes(value.toLowerCase());
  const left = numeric(text);
  const right = numeric(value);
  if (left === undefined || right === undefined) return false;
  return operator === "lt" ? left < right : left > right;
}

function readJson(message: PeekedMessage): unknown {
  if (message.bodyEncoding === "base64") return undefined;
  if (typeof message.body !== "string") return message.body;
  if (!message.bodyIsJson) return undefined;
  try {
    // Keep large numeric identifiers exact. Older webviews without source tokens must not match rounded IDs.
    return JSON.parse(message.body, (_key: string, value: unknown, context?: { source?: string }) => {
      if (typeof value !== "number") return value;
      return context?.source ?? (Number.isInteger(value) && !Number.isSafeInteger(value) ? undefined : value);
    });
  } catch {
    return undefined;
  }
}

function readKey(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, key)) return undefined;
  if (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) return undefined;
  return (value as Record<string, unknown>)[key];
}

function pathKeys(key: string) {
  if (key.startsWith("/")) return key.slice(1).split("/").map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"));
  return key.replace(/\[(\d+)\]/g, ".$1").replace(/^\./, "").split(".");
}

export function compileAdvancedFilter(filter: AdvancedFilter) {
  const terms = filter.conditions.map((condition) => ({
    condition, path: condition.field === "json" ? pathKeys(condition.key) : [],
  }));
  return (message: PeekedMessage) => {
    let parsed = false;
    let json: unknown;
    const matches = ({ condition, path }: typeof terms[number]) => {
      const { field, key } = condition;
      if (field === "source") return compare(isDeadLetterMessage(message) ? "dlq" : "normal", condition);
      if (field === "property") return compare(readKey(message.applicationProperties, key), condition);
      if (field === "json") {
        if (!parsed) { json = readJson(message); parsed = true; }
        return compare(path.reduce<unknown>(readKey, json), condition);
      }
      // Insights groups missing and empty DLQ reasons in the same bucket.
      if (field === "deadLetterReason" && condition.operator === "equals" && !condition.value) {
        return !message.deadLetterReason;
      }
      return compare(message[field] ?? undefined, condition);
    };
    return filter.match === "all" ? terms.every(matches) : terms.some(matches);
  };
}
