import { z } from "zod";
import { ListEntitiesResultSchema, PeekResultSchema, safeInvoke } from "../schemas/ipc";
import { MAX_LOADED_BYTES, MAX_LOADED_MESSAGES, messageBytes } from "../store/messageSlice";
import type { PeekedMessage, PeekSource } from "../types";
import { peekArgv, type PeekTarget } from "./peekArgv";

export const MAX_TARGETS = 50;
export const MAX_PER_SOURCE = 500;
export const MAX_MATCHES = 500;

export type Entity = PeekTarget | { kind: "topic"; topicName: string };

export function entityName(entity: Entity) {
  if (entity.kind === "queue") return entity.queueName;
  if (entity.kind === "topic") return entity.topicName;
  return entity.topicName + "/" + entity.subscriptionName;
}

export function entityKey(entity: Entity) {
  return entity.kind === "subscription" ? JSON.stringify([entity.kind, entity.topicName, entity.subscriptionName])
    : JSON.stringify([entity.kind, entity.kind === "queue" ? entity.queueName.toLowerCase() : entity.topicName]);
}

export function byName(left: Entity, right: Entity) {
  return entityName(left).localeCompare(entityName(right)) || left.kind.localeCompare(right.kind);
}

export async function listScope(connectionId: string, filter: string): Promise<Entity[]> {
  const { queues, topics } = await safeInvoke("list_entities", ListEntitiesResultSchema, { args: { connectionId } });
  const entities: Entity[] = queues.map((queueName) => ({
    kind: "queue", queueName, topicName: null, subscriptionName: null,
  }));
  for (const [topicName, subscriptions] of Object.entries(topics)) {
    entities.push({ kind: "topic", topicName });
    for (const subscriptionName of subscriptions) {
      entities.push({ kind: "subscription", queueName: null, topicName, subscriptionName });
    }
  }
  const term = filter.trim().toLowerCase();
  return entities.filter((item) => entityName(item).toLowerCase().includes(term));
}

export type ReadProgress = {
  total: number;
  completed: number;
  current: string;
  errors: string[];
};

export type ReadTask<T> = (signal: AbortSignal, publish: (report: T) => void) => Promise<void>;

export const traceQuerySchema = z.object({
  correlationId: z.string().refine((value) => value.trim().length > 0),
  filter: z.string(),
  mode: z.enum(["normal", "dlq", "both"]),
  count: z.number().int().min(1).max(MAX_PER_SOURCE),
});
export type TraceQuery = z.infer<typeof traceQuerySchema>;
export type TraceHit = { target: PeekTarget; source: PeekSource; message: PeekedMessage };
export type TraceReport = ReadProgress & {
  scanned: number;
  matches: TraceHit[];
  sources: { target: PeekTarget; source: PeekSource; scanned: number; limited: boolean }[];
  budgetReached: boolean;
};

async function peekSource(signal: AbortSignal, connectionId: string, target: PeekTarget, count: number, source: PeekSource) {
  const runId = crypto.randomUUID();
  const cancel = () => {
    void safeInvoke("stop_current_operation", z.null().optional(), { runId }).catch(() => {
      // safeInvoke logs native failures. Aborting still prevents further peeks and late results.
    });
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await safeInvoke("peek_messages", PeekResultSchema, {
      args: { connectionId, runId, argv: peekArgv(target, count, source) },
    });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function time(hit: TraceHit) {
  const timestamp = Date.parse(hit.message.enqueuedTimeUtc ?? "");
  return Number.isFinite(timestamp) ? timestamp : Infinity;
}

export function traceMessages(connectionId: string, query: TraceQuery): ReadTask<TraceReport> {
  return async (signal, publish) => {
    const { correlationId, filter, mode, count } = traceQuerySchema.parse(query);
    const targets = (await listScope(connectionId, filter))
      .filter((target): target is PeekTarget => target.kind !== "topic").sort(byName);
    const sources: PeekSource[] = mode === "both" ? ["normal", "dlq"] : [mode];
    const report: TraceReport = {
      total: targets.length, completed: 0, current: "", errors: [], scanned: 0,
      matches: [], sources: [], budgetReached: false,
    };
    let retained = 0;
    const update = () => publish({
      ...report, errors: [...report.errors], sources: [...report.sources],
      matches: [...report.matches].sort((a, b) => time(a) - time(b)),
    });

    // Independent source reads preserve one result when its sibling fails or reaches the frame limit.
    for (const target of targets.slice(0, MAX_TARGETS)) {
      for (const source of sources) {
        if (signal.aborted) return;
        report.current = entityName(target) + " · " + source;
        update();
        const limit = Math.min(count, MAX_LOADED_MESSAGES - report.scanned);
        try {
          const page = await peekSource(signal, connectionId, target, limit, source);
          if (signal.aborted) return;
          const start = report.scanned;
          for (const message of page.messages.slice(0, limit)) {
            report.scanned++;
            if (message.correlationId !== correlationId) continue;
            retained += messageBytes(message);
            if (retained > MAX_LOADED_BYTES) { report.budgetReached = true; break; }
            report.matches.push({ target, source, message });
            if (report.matches.length >= MAX_MATCHES) { report.budgetReached = true; break; }
          }
          const scanned = report.scanned - start;
          report.sources.push({
            target, source, scanned,
            limited: Boolean(page.truncatedSources?.length) || page.messages.length >= limit || scanned < page.messages.length,
          });
        } catch (error) {
          if (signal.aborted) return;
          report.errors.push(report.current + " · " + String(error));
        }
        if (source === sources[sources.length - 1]) report.completed++;
        if (report.budgetReached || report.scanned >= MAX_LOADED_MESSAGES) {
          report.budgetReached = true;
          update();
          return;
        }
      }
    }
    if (!signal.aborted) update();
  };
}
