import { describe, expect, it } from "vitest";
import type { PeekedMessage } from "../types";
import { emptyFilters, messageFiltersSchema, type Condition } from "./advancedFilters";
import { exactMessageFilter, filterMessages } from "./messageSearch";

const first: PeekedMessage = {
  messageId: "order-123", sequenceNumber: "9007199254740993", bodyIsJson: true, deliveryCount: 10,
  body: '{"lines":[{"id":9007199254740993}],"status":"Retry","a.b":{"n":null}}',
  subject: "Order", contentType: "application/json", correlationId: "C1", partitionKey: null, traceParent: null,
  applicationProperties: { "tenant.name": "Blue", valid: false }, enqueuedTimeUtc: null, expiresAtUtc: null,
  sourceSubQueue: "deadLetter", deadLetterReason: "Rejected", _source: "Dead Letter Queue: orders",
};
const second = { ...first, messageId: "msg-2", deliveryCount: 2, correlationId: "C2",
  body: { status: "received" }, applicationProperties: null, deadLetterReason: "Rejected again" };

function condition(field: Condition["field"], operator: Condition["operator"], value = "", key = ""): Condition {
  return { field, operator, value, key };
}

function matching(...conditions: Condition[]) {
  return filterMessages([first, second], { ...emptyFilters, advanced: { match: "all", conditions } });
}

describe("advanced message filters", () => {
  it("combines typed properties, nested array paths and exact IDs without rounding or altering the source", () => {
    expect(matching(
      condition("property", "equals", "Blue", "tenant.name"),
      condition("property", "equals", "false", "valid"),
      condition("json", "equals", "9007199254740993", "lines[0].id"),
      condition("sequenceNumber", "gt", "9007199254740992"),
      condition("json", "exists", "", "/a.b/n"),
      condition("deliveryCount", "gt", "9"),
    )).toEqual([first]);
    expect(matching(condition("json", "equals", "9007199254740992", "lines.0.id"))).toEqual([]);
    expect(matching(condition("property", "equals", "blue", "tenant.name"))).toEqual([]);
    expect(first.body).toContain("9007199254740993");
  });

  it("applies AND between text filters and an OR group, and handles object bodies", () => {
    const conditions = [condition("json", "equals", "received", "status"), condition("subject", "contains", "ORDER")];
    expect(filterMessages([first, second], { ...emptyFilters, body: "RETRY", advanced: { match: "any", conditions } })).toEqual([first]);
    expect(matching(...conditions)).toEqual([second]);
    expect(matching(condition("deliveryCount", "lt", "5"))).toEqual([second]);
    expect(matching(condition("property", "missing", "", "valid"))).toEqual([second]);
  });

  it("ignores inherited keys, invalid JSON and binary messages", () => {
    expect(matching(condition("property", "exists", "", "toString"))).toEqual([]);
    expect(matching(condition("json", "exists", "", "__proto__.constructor"))).toEqual([]);
    const messages = [{ ...first, body: "{" }, { ...first, bodyEncoding: "base64" as const }];
    expect(filterMessages(messages, { ...emptyFilters, advanced: {
      match: "any", conditions: [condition("json", "exists", "", "status")],
    } })).toEqual([]);
    expect(messageFiltersSchema.safeParse({ ...emptyFilters, advanced: {
      match: "any", conditions: [condition("json", "equals", "value", "")],
    } }).success).toBe(false);
  });

  it("selects the exact Insights DLQ reason, including empty reasons and no active messages", () => {
    const empty = [null, "", undefined].map((deadLetterReason) => ({ ...first, deadLetterReason }));
    const messages = [first, second, ...empty, { ...empty[0], sourceSubQueue: "active" as const }];
    expect(filterMessages(messages, exactMessageFilter("deadLetterReason", ""))).toEqual(empty);
    expect(filterMessages(messages, exactMessageFilter("deadLetterReason", "Rejected"))).toEqual([first]);
  });
});
