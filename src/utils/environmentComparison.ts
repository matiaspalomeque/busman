import {
  ListSubscriptionRulesResultSchema, QueuePropertiesSchema, SubscriptionPropertiesSchema, TopicPropertiesSchema, safeInvoke,
} from "../schemas/ipc";
import type { Connection, QueueProperties, SubscriptionProperties, SubscriptionRule } from "../types";
import {
  byName, entityKey, entityName, listScope, MAX_TARGETS, type Entity, type ReadProgress, type ReadTask,
} from "./investigation";
import type { z } from "zod";

const configuration = [
  "status", "defaultMessageTimeToLive", "requiresSession", "maxDeliveryCount", "forwardTo",
  "forwardDeadLetteredMessagesTo", "lockDuration", "deadLetteringOnMessageExpiration",
  "enableBatchedOperations", "autoDeleteOnIdle", "maxSizeInMegabytes", "requiresDuplicateDetection",
  "enablePartitioning", "maxMessageSizeInKilobytes", "duplicateDetectionHistoryTimeWindow", "supportOrdering", "enableDeadLetteringOnFilterEvaluationExceptions",
] as const satisfies readonly (keyof QueueProperties | keyof SubscriptionProperties | keyof z.infer<typeof TopicPropertiesSchema>)[];

type Field = typeof configuration[number];
type Settings = Partial<Record<Field, string | number | boolean | null>>;
type Difference = {
  entity: Entity;
  field: Field | "presence" | "rule";
  name?: string;
  left: string | null;
  right: string | null;
};

export const MAX_DIFFERENCES = 500;
export type ComparisonReport = ReadProgress & { differences: Difference[]; limitReached: boolean };

function properties(connectionId: string, target: Entity): Promise<Settings> {
  if (target.kind === "topic") {
    return safeInvoke("get_topic_properties", TopicPropertiesSchema, { args: { connectionId, topicName: target.topicName } });
  }
  if (target.kind === "queue") {
    return safeInvoke("get_queue_properties", QueuePropertiesSchema, { args: { connectionId, queueName: target.queueName } });
  }
  return safeInvoke("get_subscription_properties", SubscriptionPropertiesSchema, {
    args: { connectionId, topicName: target.topicName, subscriptionName: target.subscriptionName },
  });
}

function canonicalRule(rule: SubscriptionRule) {
  // Object member order, including SQL parameters and correlation properties, is immaterial.
  return JSON.stringify({ filter: rule.filter, action: rule.action }, (_key, value: unknown) => {
    if (value === null || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  }, 2);
}

async function rules(connectionId: string, target: Extract<Entity, { kind: "subscription" }>) {
  const result = await safeInvoke("list_subscription_rules", ListSubscriptionRulesResultSchema, {
    args: { connectionId, topicName: target.topicName, subscriptionName: target.subscriptionName },
  });
  return new Map(result.rules.map((rule) => [rule.name, canonicalRule(rule)]));
}

type Profile = Pick<Connection, "name" | "id">;

export function compareProfiles(left: Profile, right: Profile, filter: string): ReadTask<ComparisonReport> {
  return async (signal, publish) => {
    if (left.id === right.id) throw new Error("Select two different profiles.");
    const list = async (profile: Profile) => {
      try {
        const entities = await listScope(profile.id, filter);
        return new Map(entities.map((entity) => [entityKey(entity), entity]));
      } catch (error) {
        throw new Error(profile.name + " · " + String(error));
      }
    };
    // An unreadable namespace must never be reported as an empty one.
    const [a, b] = await Promise.all([list(left), list(right)]);
    const union = [...new Map([...a, ...b]).values()].sort(byName);
    const report: ComparisonReport = {
      total: union.length, completed: 0, current: "", errors: [], differences: [], limitReached: false,
    };
    const update = () => publish({ ...report, differences: [...report.differences], errors: [...report.errors] });
    const add = (row: Difference) => {
      report.differences.push(row);
      if (report.differences.length >= MAX_DIFFERENCES) report.limitReached = true;
    };
    async function pair<T>(kind: string, read: (connectionId: string) => Promise<T>) {
      const request = (profile: Profile) => read(profile.id).catch((error: unknown) => {
        report.errors.push(profile.name + " · " + report.current + " · " + kind + " · " + String(error));
        return null;
      });
      return Promise.all([request(left), request(right)]);
    }

    for (const entity of union.slice(0, MAX_TARGETS)) {
      if (signal.aborted) return;
      report.current = entityName(entity);
      update();
      const key = entityKey(entity);
      const firstEntity = a.get(key);
      const secondEntity = b.get(key);
      if (!firstEntity || !secondEntity) {
        add({ entity, field: "presence", left: firstEntity ? "present" : null, right: secondEntity ? "present" : null });
      } else {
        const [first, second] = await pair("properties", id => properties(id, id === left.id ? firstEntity : secondEntity));
        if (signal.aborted) return;
        if (first && second) {
          for (const field of configuration) {
            if (first[field] === second[field]) continue;
            add({ entity, field, left: first[field] == null ? null : String(first[field]),
              right: second[field] == null ? null : String(second[field]) });
            if (report.limitReached) break;
          }
        }
        if (entity.kind === "subscription" && !report.limitReached) {
          const [firstRules, secondRules] = await pair("rules", (id) => rules(id, entity));
          if (signal.aborted) return;
          if (firstRules && secondRules) {
            const names = new Set([...firstRules.keys(), ...secondRules.keys()]);
            for (const name of names) {
              if (firstRules.get(name) === secondRules.get(name)) continue;
              add({ entity, field: "rule", name, left: firstRules.get(name) ?? null, right: secondRules.get(name) ?? null });
              if (report.limitReached) break;
            }
          }
        }
      }
      report.completed++;
      if (report.limitReached) break;
    }
    if (!signal.aborted) update();
  };
}
