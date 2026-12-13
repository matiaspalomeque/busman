import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import type { PeekedMessage } from "../../types";
import { MAX_TARGETS, traceMessages, type TraceReport } from "../../utils/investigation";
import { CompareModal, InvestigationModal } from "./InvestigationModals";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../utils/logging", () => ({ logHandledError: vi.fn() }));

const ipc = vi.mocked(invoke);
const profiles = [
  { id: "a", name: "First", connectionString: "first", env: {} },
  { id: "b", name: "Second", connectionString: "second", env: {} },
];
const message: PeekedMessage = {
  messageId: "m1", sequenceNumber: "1", correlationId: "Trace-1", enqueuedTimeUtc: "2026-01-01T00:00:00Z",
  contentType: null, body: "first body", _source: "Normal Queue: orders", subject: null, partitionKey: null,
  traceParent: null, applicationProperties: { tag: "test" }, expiresAtUtc: null,
};
const button = (name: string) => screen.getByRole("button", { name });

function pendingResponse() {
  let finish!: (value: unknown) => void;
  const promise = new Promise((resolve) => { finish = resolve; });
  return { promise, finish };
}

beforeEach(() => {
  ipc.mockReset();
  useAppStore.setState(useAppStore.getInitialState());
  const store = useAppStore.getState();
  store.setConnections(profiles);
  store.setActiveConnectionId("a");
});

describe("correlation trace", () => {
  it("peeks each source independently and compares only exact matches in chronological order", async () => {
    ipc.mockResolvedValueOnce({ queues: ["orders"], topics: { events: ["billing"] } })
      .mockResolvedValueOnce({ messages: [{ ...message, messageId: "m2", body: "QUJD", bodyEncoding: "base64",
        enqueuedTimeUtc: "2026-01-01T00:01:00Z" }], truncatedSources: ["normal"] })
      .mockRejectedValueOnce("denied")
      .mockResolvedValueOnce({ messages: [message, { ...message, correlationId: "trace-1", messageId: "wrong" }] })
      .mockResolvedValueOnce({ messages: [] });
    const close = vi.fn();
    render(<InvestigationModal onClose={close} initialCorrelationId="Trace-1" />);
    expect(document.activeElement).toBe(screen.getByDisplayValue("Trace-1"));
    fireEvent.click(button("Search"));
    await screen.findByText("Bodies differ");
    expect(screen.getByText("Matches 2 · Messages inspected 3")).toBeTruthy();
    expect(screen.getByText(/events\/billing · dlq · denied/)).toBeTruthy();
    expect(screen.getByText(/1 source reached/)).toBeTruthy();
    expect(screen.getByText(/events\/billing · Normal · 1 · Limit reached/)).toBeTruthy();
    button("Search").focus();
    fireEvent.keyDown(button("Search"), { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByText(/Partial results · 1 read error/));
    expect(screen.queryByText("wrong")).toBeNull();
    expect(screen.getAllByRole("time").map((time) => time.textContent)).toEqual([
      "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z",
    ]);
    expect(screen.getByLabelText(/A · UTF-8/).textContent).toBe("first body");
    expect(screen.getByLabelText(/B · Base64/).textContent).toBe("QUJD");
    fireEvent.click(button("Use message 2 as A"));
    expect(screen.getByLabelText(/A · Base64/).textContent).toBe("QUJD");
    expect(ipc.mock.calls.map(([command]) => command)).toEqual(["list_entities", ...Array(4).fill("peek_messages")]);
    expect(ipc).toHaveBeenNthCalledWith(2, "peek_messages", { args: {
      connectionId: "a", argv: ["topic", "events", "billing", "50", "normal", ""], runId: expect.any(String),
    } });
    expect(ipc).toHaveBeenNthCalledWith(5, "peek_messages", { args: {
      connectionId: "a", argv: ["queue", "orders", "50", "dlq", ""], runId: expect.any(String),
    } });
    expect(useAppStore.getState().peekMessages).toEqual([]);
    fireEvent.keyDown(button("Search"), { key: "Escape" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("retains partial results on Stop and cancels only the in-flight run", async () => {
    const pending = pendingResponse();
    ipc.mockResolvedValueOnce({ queues: ["orders", "payments"], topics: {} })
      .mockResolvedValueOnce({ messages: [message] }).mockReturnValueOnce(pending.promise).mockResolvedValueOnce(null);
    render(<InvestigationModal onClose={vi.fn()} initialCorrelationId="Trace-1" />);
    fireEvent.click(button("Search"));
    await waitFor(() => expect(ipc).toHaveBeenCalledTimes(3));
    const { args } = ipc.mock.calls[2][1] as { args: { runId: string } };
    fireEvent.click(button("Stop"));
    expect(ipc).toHaveBeenCalledWith("stop_current_operation", { runId: args.runId });
    await act(async () => pending.finish({ messages: [{ ...message, messageId: "too late" }] }));
    expect(screen.getByDisplayValue("first body")).toBeTruthy();
    expect(screen.queryByText("too late")).toBeNull();
    expect(ipc).toHaveBeenCalledTimes(4);
  });

  it("discards a late result after A → B → A and does not peek further sources", async () => {
    const pending = pendingResponse();
    ipc.mockResolvedValueOnce({ queues: ["orders"], topics: {} }).mockReturnValueOnce(pending.promise);
    const close = vi.fn();
    render(<InvestigationModal onClose={close} initialCorrelationId="Trace-1" />);
    fireEvent.click(button("Search"));
    await waitFor(() => expect(ipc).toHaveBeenCalledTimes(2));
    act(() => {
      useAppStore.getState().setActiveConnectionId("b");
      useAppStore.getState().setActiveConnectionId("a");
    });
    await act(async () => pending.finish({ messages: [message] }));
    expect(close).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(ipc.mock.calls.filter(([cmd]) => cmd === "peek_messages")).toHaveLength(1);
  });

  it("bounds targets, sample size and retained matches independently", async () => {
    const queues = Array.from({ length: MAX_TARGETS + 2 }, (_, i) => "queue-" + i);
    const trace = traceMessages("a", { correlationId: "Trace-1", mode: "dlq", count: 500, filter: "QUEUE" });
    const run = async () => {
      let last!: TraceReport;
      await trace(new AbortController().signal, (report) => { last = report; });
      return last;
    };
    ipc.mockResolvedValueOnce({ queues, topics: {} }).mockResolvedValue({ messages: [] });
    expect(await run()).toMatchObject({ total: 52, completed: 50, scanned: 0 });
    ipc.mockResolvedValueOnce({ queues, topics: {} }).mockResolvedValue({ messages: Array(500).fill(message) });
    const matched = await run();
    expect(matched.matches).toHaveLength(500);
    expect(matched.budgetReached).toBe(true);
    ipc.mockResolvedValueOnce({ queues, topics: {} })
      .mockResolvedValue({ messages: Array(500).fill({ ...message, correlationId: "other" }) });
    expect(await run()).toMatchObject({ budgetReached: true, scanned: 5000, matches: [] });
  });
});

const config = {
  name: "billing", topicName: "events", lockDuration: "PT1M", requiresSession: false,
  defaultMessageTimeToLive: "P7D", deadLetteringOnMessageExpiration: true,
  enableDeadLetteringOnFilterEvaluationExceptions: true, maxDeliveryCount: 10,
  status: "Active", autoDeleteOnIdle: null, forwardTo: null, forwardDeadLetteredMessagesTo: null,
  enableBatchedOperations: true, createdAt: "", updatedAt: "", accessedAt: "",
  totalMessageCount: 10, activeMessageCount: 10, deadLetterMessageCount: 0,
  transferMessageCount: 0, transferDeadLetterMessageCount: 0,
};
const topic = { ...config, maxSizeInMegabytes: 1024, maxMessageSizeInKilobytes: 256, requiresDuplicateDetection: true,
  enablePartitioning: false, supportOrdering: false, duplicateDetectionHistoryTimeWindow: "PT10M" };
const sql = { name: "filter", filter: { kind: "sql", expression: "x = @x", parameters: { a: 1, b: 2 } }, action: null };
const rules = { topicName: "events", subscriptionName: "billing", rules: [sql] };

describe("environment comparison", () => {
  it("summarizes production-only queues, swaps profiles and clears obsolete results", async () => {
    const dev = { ...profiles[0], environment: "dev", name: "global-indexing-primary-connection-dev" };
    const prod = { ...profiles[1], environment: "prod", name: "global-indexing-primary-connection-prod" };
    useAppStore.getState().setConnections([dev, prod]);
    const queues = ["one", "two", "three", "four"];
    const empty = { queues: [], topics: {} };
    ipc.mockResolvedValueOnce(empty).mockResolvedValueOnce({ queues, topics: {} })
      .mockResolvedValueOnce({ queues, topics: {} }).mockResolvedValueOnce(empty);
    render(<CompareModal onClose={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByLabelText("Profile A"));
    expect(screen.getByText(dev.name)).toBeTruthy();
    expect(screen.getByText(prod.name)).toBeTruthy();
    fireEvent.click(button("Read-only"));
    expect(screen.getByText(/first 50 entities/).hidden).toBe(false);
    fireEvent.click(button("Compare"));
    await screen.findByRole("heading", { name: /4 queues only in PROD/ });
    expect(screen.getByText("4 of 4 entities checked")).toBeTruthy();
    expect(screen.queryByText("Presence")).toBeNull();
    expect(screen.getAllByText("Present")).toHaveLength(4);
    expect(screen.getAllByText("Missing")).toHaveLength(4);
    fireEvent.click(button("Swap profiles"));
    expect(screen.queryByRole("table")).toBeNull();
    expect((screen.getByLabelText("Profile A") as HTMLSelectElement).value).toBe(prod.id);
    fireEvent.click(button("Compare"));
    await screen.findByRole("heading", { name: /4 queues only in PROD/ });
    expect(screen.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Entity", "PROD", "DEV"]);
    expect(useAppStore.getState().activeConnectionId).toBe(dev.id);
  });

  it("uses profile labels for identical environment names and filters locally", async () => {
    useAppStore.getState().setConnections(profiles.map(profile => ({ ...profile, environment: "qa" })));
    ipc.mockResolvedValueOnce({ queues: ["one"], topics: {} })
      .mockResolvedValueOnce({ queues: ["two"], topics: {} });
    render(<CompareModal onClose={vi.fn()} />);
    fireEvent.click(button("Compare"));
    await screen.findByText("2 differences found");
    expect(screen.getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Entity", "Profile A", "Profile B"]);
    fireEvent.click(button("Only in Profile B 1"));
    expect(screen.queryByText("one")).toBeNull();
    expect(screen.getByText("two")).toBeTruthy();
    fireEvent.click(button("All 2"));
    expect(screen.getByText("one")).toBeTruthy();
    expect(ipc).toHaveBeenCalledTimes(2);
  });

  it("distinguishes a full match from an incomplete read with zero differences", async () => {
    const entities = { queues: [], topics: { events: [] } };
    ipc.mockResolvedValueOnce(entities).mockResolvedValueOnce(entities).mockResolvedValueOnce(topic).mockResolvedValueOnce(topic)
      .mockResolvedValueOnce(entities).mockResolvedValueOnce(entities).mockResolvedValueOnce(topic).mockRejectedValueOnce("no access");
    render(<CompareModal onClose={vi.fn()} />);
    fireEvent.click(button("Compare"));
    await screen.findByText("No differences found");
    fireEvent.click(button("Compare"));
    await screen.findByText("Partial results · 1 read error");
    expect(screen.queryByText("No differences found")).toBeNull();
    expect(screen.getByText("Incomplete comparison")).toBeTruthy();
  });

  it("reads just the requested queue in both profiles and skips volatile queue counters", async () => {
    const entities = { queues: ["orders", "other"], topics: { events: ["billing"] } };
    const queue = {
      ...config, name: "orders", maxSizeInMegabytes: 1024, maxMessageSizeInKilobytes: 256,
      requiresDuplicateDetection: true, enablePartitioning: false, sizeInBytes: 10, scheduledMessageCount: 1,
    };
    ipc.mockResolvedValueOnce(entities).mockResolvedValueOnce({ ...entities, queues: ["ORDERS"] })
      .mockResolvedValueOnce(queue).mockResolvedValueOnce({ ...queue, sizeInBytes: 0, scheduledMessageCount: 0,
        forwardDeadLetteredMessagesTo: "review", requiresDuplicateDetection: false });
    render(<CompareModal onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Name contains"), { target: { value: "ORDERS" } });
    fireEvent.click(button("Compare"));
    await screen.findByText("2 differences found");
    expect(screen.getByText("Forward Dead Letters To")).toBeTruthy();
    expect(screen.getByText("Duplicate Detection")).toBeTruthy();
    expect(ipc).toHaveBeenCalledTimes(4);
    expect(ipc).toHaveBeenCalledWith("get_queue_properties", { args: { connectionId: "b", queueName: "ORDERS" } });
  });

  it("compares membership, properties and complete subscription rules while ignoring runtime changes and key order", async () => {
    ipc.mockResolvedValueOnce({ queues: ["only-a"], topics: { events: ["billing"] } })
      .mockResolvedValueOnce({ queues: [], topics: { events: ["billing"], "only-b": [] } })
      .mockResolvedValueOnce(topic).mockResolvedValueOnce({ ...topic, supportOrdering: true, duplicateDetectionHistoryTimeWindow: "PT1H" })
      .mockResolvedValueOnce(config).mockResolvedValueOnce({ ...config, defaultMessageTimeToLive: "P8D",
        requiresSession: true, maxDeliveryCount: 3, forwardTo: "archive", totalMessageCount: 99 })
      .mockResolvedValueOnce(rules).mockResolvedValueOnce({ ...rules, rules: [
        { ...sql, filter: { ...sql.filter, parameters: { b: 2, a: 1 } } },
        { name: "extra", filter: { kind: "true" }, action: null },
      ] });
    render(<CompareModal onClose={vi.fn()} />);
    fireEvent.click(button("Compare"));
    await screen.findByText("9 differences found");
    expect(screen.getByText("Ordered delivery")).toBeTruthy();
    expect(screen.getByText("Duplicate detection window")).toBeTruthy();
    expect(ipc).toHaveBeenCalledWith("get_topic_properties", { args: { connectionId: "a", topicName: "events" } });
    expect(screen.getByText("Rule · extra")).toBeTruthy();
    expect(screen.queryByText("Rule · filter")).toBeNull();
    expect(screen.getByText("Default Message TTL")).toBeTruthy();
    expect(screen.getByText("Session Support")).toBeTruthy();
    expect(screen.getByText("Max Delivery Count")).toBeTruthy();
    expect(screen.getByText("Forward To")).toBeTruthy();
    expect(screen.getByText("only-a")).toBeTruthy();
    expect(screen.getByText("only-b")).toBeTruthy();
    expect(screen.queryByText("Total Messages")).toBeNull();
    expect(useAppStore.getState().activeConnectionId).toBe("a");
    expect(ipc).toHaveBeenCalledTimes(8);
    expect(ipc).toHaveBeenCalledWith("list_subscription_rules", {
      args: { connectionId: "b", topicName: "events", subscriptionName: "billing" },
    });
    fireEvent.change(screen.getByLabelText("Profile A"), { target: { value: "b" } });
    expect(screen.queryByText("only-a")).toBeNull();
  });

  it("preserves a rule difference if reading properties failed on one side", async () => {
    const entities = { queues: [], topics: { events: ["billing"] } };
    ipc.mockResolvedValueOnce(entities).mockResolvedValueOnce(entities)
      .mockResolvedValueOnce(topic).mockResolvedValueOnce(topic)
      .mockResolvedValueOnce(config).mockRejectedValueOnce("no access")
      .mockResolvedValueOnce(rules).mockResolvedValueOnce({ ...rules, rules: [
        { ...sql, action: { expression: "SET x=1" } },
      ] });
    render(<CompareModal onClose={vi.fn()} />);
    fireEvent.click(button("Compare"));
    await screen.findByText("Rule · filter");
    expect(screen.getByText(/Second · events\/billing · properties · no access/)).toBeTruthy();
    expect(screen.getByText(/SET x=1/)).toBeTruthy();
    expect(screen.queryByText("Missing")).toBeNull();
  });

  it("never treats an unreadable namespace as an empty one", async () => {
    ipc.mockResolvedValueOnce({ queues: ["q"], topics: {} }).mockRejectedValueOnce("no access");
    render(<CompareModal onClose={vi.fn()} />);
    fireEvent.click(button("Compare"));
    expect((await screen.findByRole("alert")).textContent).toContain("Second · no access");
    expect(screen.queryByText("Missing")).toBeNull();
  });

  it("drops both snapshots after a non-active profile edit and ignores the pending result", async () => {
    const pending = pendingResponse();
    const entities = { queues: ["shared"], topics: {} };
    ipc.mockResolvedValueOnce(entities).mockReturnValueOnce(pending.promise);
    const close = vi.fn();
    render(<CompareModal onClose={close} />);
    fireEvent.click(button("Compare"));
    act(() => useAppStore.getState().setConnections([profiles[0], { ...profiles[1], name: "replacement" }]));
    await act(async () => pending.finish(entities));
    expect(close).toHaveBeenCalledOnce();
    expect(ipc).toHaveBeenCalledTimes(2);
  });
});
