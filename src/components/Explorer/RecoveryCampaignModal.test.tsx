import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { useAppStore } from "../../store/appStore";
import { JOURNAL_KEY, loadOperationJournal } from "../../store/operationJournal";
import type { Connection, PeekedMessage } from "../../types";
import { filterMessages } from "../../utils/messageSearch";
import type { RecoveryParams } from "../../utils/recoveryCampaign";
import { MessageGrid } from "./MessageGrid";
import { MessageInsightsPanel } from "./MessageInsightsPanel";
import { RecoveryButton, RecoveryCampaignModal } from "./RecoveryCampaignModal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => vi.fn()) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));

const transport = vi.mocked(invoke);
const connection: Connection = { id: "dev", name: "Development", connectionString: "Endpoint=sb://example.servicebus.windows.net/;", env: {} };
type Batch = RecoveryParams & { runId: string };
const calls = () => transport.mock.calls.filter(([cmd]) => cmd === "recover_dlq")
  .map(([, options]) => (options as { args: Batch }).args);

function message(sequenceNumber: string, overrides: Partial<PeekedMessage> = {}): PeekedMessage {
  return { sequenceNumber, messageId: `order-${sequenceNumber}`, sessionId: "session", body: { private: "payload" },
    subject: null, contentType: "application/json", correlationId: null, partitionKey: null, traceParent: null,
    applicationProperties: null, enqueuedTimeUtc: null, expiresAtUtc: null,
    sourceSubQueue: "deadLetter", _source: "Dead Letter Queue: orders", deadLetterReason: "OldSchema", ...overrides };
}

function completion(args: Batch, status = "success", sent = args.targets.length, settled = sent) {
  const counts = { sent, settled, sendUnconfirmed: 0, settlementUnconfirmed: sent - settled };
  return { exitCode: status === "success" ? 0 : status === "stopped" ? 130 : -2, elapsedMs: 1, result: {
    version: 1, runId: args.runId, status, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(),
    counts: { ...counts, sources: { dlq: counts } },
  } };
}

function button(name: string | RegExp) {
  return screen.getByRole("button", { name }) as HTMLButtonElement;
}

async function selectAll() {
  render(<RecoveryCampaignModal messages={useAppStore.getState().peekMessages} onClose={vi.fn()} />);
  await screen.findByText(/temporarily lock up to 120 messages/);
  fireEvent.click(button("Select all loaded matches"));
}

beforeEach(async () => {
  transport.mockReset();
  localStorage.clear();
  await i18n.changeLanguage("en");
  useAppStore.setState(useAppStore.getInitialState());
  const store = useAppStore.getState();
  store.setConnections([connection]);
  store.setActiveConnectionId(connection.id);
  store.setExplorerQueue("orders");
  store.setPeekResults([message("3"), message("1"), message("2")]);
  transport.mockImplementation(async (cmd, options) => {
    if (cmd === "recovery_scan_budget") return 120;
    if (cmd === "recover_dlq") return completion((options as { args: Batch }).args);
    throw new Error(`Unexpected command ${cmd}`);
  });
});

describe("selective DLQ recovery", () => {
  it("opens an exact Insights reason, freezes eligible matches and sends the trial and remaining batches once", async () => {
    const store = useAppStore.getState();
    store.setPeekResults([
      message("9007199254740994"), message("9007199254740993", { state: "deferred" }), message("42"),
      message("43", { deadLetterReason: "OldSchemaV2" }), message("44", { deadLetterReason: "oldschema" }),
      message("45", { sourceSubQueue: "active", _source: "Queue: orders" }),
      message("46", { sourceSubQueue: "transferDeadLetter" }), message("invalid"),
    ]);
    store.setGridFilter("body", "unrelated");
    store.setGridPage(2);
    store.setIsInsightsPanelOpen(true);
    const { rerender } = render(<MessageInsightsPanel />);
    fireEvent.click(button("Show 5 DLQ messages with the exact reason “OldSchema”"));
    expect(useAppStore.getState()).toMatchObject({ isInsightsPanelOpen: false, gridPage: 1 });
    rerender(<MessageGrid />);
    expect(screen.queryByText("order-43")).toBeNull();
    expect(screen.queryByText("order-44")).toBeNull();
    expect(screen.queryByText("order-45")).toBeNull();
    fireEvent.click(button("Recover DLQ messages"));
    await screen.findByText(/temporarily lock up to 120 messages/);
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    expect(button("Preview recovery").disabled).toBe(true);
    fireEvent.click(button("Select all loaded matches"));
    fireEvent.click(screen.getByLabelText("Select order-42 #42"));
    fireEvent.change(screen.getByLabelText("Trial batch size"), { target: { value: "1" } });
    fireEvent.click(button("Preview recovery"));
    const modal = within(screen.getByRole("dialog"));
    expect(modal.getByText(/resend 1 of 2 selected/)).toBeTruthy();
    expect(modal.queryByText("order-42")).toBeNull();
    expect(calls()).toHaveLength(0);
    act(() => {
      store.clearGridFilters();
      store.appendPeekResults([message("7")]);
    });
    fireEvent.click(button("Send trial batch (1)"));
    await screen.findByText("Review trial results");
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelectorAll("table")).toHaveLength(1);
    expect(dialog.textContent).not.toContain("order-9007199254740993");
    expect(dialog.textContent).toContain("order-9007199254740994");
    expect(calls()).toEqual([expect.objectContaining({
      connectionId: "dev", queueName: "orders", mode: "dlq", destQueue: "orders", phase: "trial",
      cohortSize: 2, maxMessages: 1, messagesPerSecond: 1, scanBudget: 120,
      targets: [{ sequenceNumber: "9007199254740993", messageId: "order-9007199254740993", sessionId: "session", state: "deferred" }],
    })]);
    const returned = message("50", { applicationProperties: { BusmanReplayRunId: calls()[0].runId } });
    transport.mockResolvedValueOnce({ messages: [returned, returned] });
    fireEvent.click(button(/Check for returns/));
    await screen.findByText(/1 accepted · 1 removed from DLQ · 1 pending removal · 1 return observed/);
    expect(transport).toHaveBeenLastCalledWith("peek_messages", { args: {
      connectionId: "dev", runId: expect.any(String), argv: ["queue", "orders", "120", "dlq", ""],
    } });
    expect(useAppStore.getState().peekMessages.map((m) => m.sequenceNumber)).not.toContain("50");

    fireEvent.change(screen.getByLabelText("Maximum messages per second"), { target: { value: "8" } });
    fireEvent.click(button("Send remaining messages (1)"));
    await screen.findByText("Recovery results");
    expect(calls()[1]).toMatchObject({ phase: "remainder", cohortSize: 2, maxMessages: 1, messagesPerSecond: 8,
      targets: [{ sequenceNumber: "9007199254740994", messageId: "order-9007199254740994", sessionId: "session" }] });
    expect(calls()[1].runId).not.toBe(calls()[0].runId);
    expect(useAppStore.getState().peekMessages.map((m) => m.sequenceNumber)).toEqual(["42", "43", "44", "45", "46", "invalid", "7"]);
    expect(screen.getByText(/2 accepted · 2 removed from DLQ · 0 pending removal/)).toBeTruthy();
    const { entries } = loadOperationJournal();
    expect(entries).toHaveLength(2);
    expect(entries[1]).toMatchObject({ status: "success", operation: "Recovery",
      scope: { connectionId: "dev", replaySource: '["queue","orders"]', mode: "dlq", destination: "orders",
        recovery: { phase: "trial", cohortSize: 2, maxMessages: 1, messagesPerSecond: 1, scanBudget: 120 } },
      replayReturns: [{ sequenceNumber: "50" }],
    });
    expect(localStorage.getItem(JOURNAL_KEY)).not.toMatch(/payload|9007199254740993|targets|session/);
  });

  it("keeps unreported reasons separate from active messages and a literal placeholder", () => {
    useAppStore.getState().setPeekResults([
      message("1", { deadLetterReason: undefined }), message("2", { deadLetterReason: null }),
      message("3", { deadLetterReason: "" }), message("4", { deadLetterReason: "(unknown)" }),
      message("5", { sourceSubQueue: "active", deadLetterReason: undefined }),
    ]);
    render(<MessageInsightsPanel />);
    fireEvent.click(button(/Show 3 DLQ messages with the exact reason “Reason not provided”/));
    const { peekMessages, gridFilters } = useAppStore.getState();
    expect(filterMessages(peekMessages, gridFilters).map((m) => m.sequenceNumber)).toEqual(["1", "2", "3"]);
  });

  it("defaults to a real trial of five and requires separate production confirmation for the parent topic", async () => {
    const store = useAppStore.getState();
    store.setConnections([{ ...connection, environment: "prod" }]);
    store.setExplorerSubscription("orders-topic", "billing");
    store.setEntities({ queues: [], topics: { "orders-topic": ["billing", "shipping"] } });
    store.setPeekResults(Array.from({ length: 6 }, (_, i) => message(String(i + 1))));
    await selectAll();
    fireEvent.click(button("Preview recovery"));
    expect(screen.getByText("orders-topic/billing · DLQ → Topic orders-topic")).toBeTruthy();
    expect(screen.getByText(/other matching subscriptions/)).toBeTruthy();
    expect(screen.getByText(/billing, shipping/)).toBeTruthy();
    expect(button("Send trial batch (5)").disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "orders-topic/billing" } });
    fireEvent.click(button("Send trial batch (5)"));
    await screen.findByText("Review trial results");
    expect(calls()[0]).toMatchObject({ topicName: "orders-topic", subscriptionName: "billing", destTopic: "orders-topic", maxMessages: 5 });
    expect(button("Send remaining messages (1)").disabled).toBe(true);
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
  });

  it("does not offer recovery on read-only connections or for active and transfer-only results", () => {
    const { rerender } = render(<RecoveryButton messages={[message("1", { sourceSubQueue: "active" }), message("2", { sourceSubQueue: "transferDeadLetter" })]} />);
    expect(screen.queryByRole("button")).toBeNull();
    act(() => useAppStore.getState().setConnections([{ ...connection, readOnly: true }]));
    rerender(<RecoveryButton messages={[message("1")]} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects invalid limits and prevents confirming a preview after leaving and reentering the source", async () => {
    await selectAll();
    for (const [name, value] of [["Maximum messages per second", "101"], ["Trial batch size", "1.5"]]) {
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
      expect(button("Preview recovery").disabled).toBe(true);
      fireEvent.change(screen.getByLabelText(name), { target: { value: "1" } });
    }
    fireEvent.click(button("Preview recovery"));
    act(() => {
      useAppStore.getState().setExplorerQueue("another");
      useAppStore.getState().setExplorerQueue("orders");
    });
    expect(button("Send trial batch (1)").disabled).toBe(true);
    expect(calls()).toHaveLength(0);
  });

  it("waits for a terminal stop and removes only the settled prefix", async () => {
    await selectAll();
    fireEvent.click(button("Preview recovery"));
    let finish!: (result: unknown) => void;
    transport.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(button("Send trial batch (3)"));
    await waitFor(() => expect(calls()).toHaveLength(1));
    transport.mockResolvedValueOnce(undefined);
    fireEvent.click(button("Stop"));
    expect(transport).toHaveBeenLastCalledWith("stop_current_operation", { runId: calls()[0].runId });
    expect(button("Stopping…").disabled).toBe(true);
    expect(useAppStore.getState().isRunning).toBe(true);
    await act(async () => finish(completion(calls()[0], "stopped", 1)));
    expect(screen.getByText(/Recovery stopped/)).toBeTruthy();
    expect(useAppStore.getState().peekMessages.map((m) => m.sequenceNumber)).toEqual(["3", "2"]);
    expect(useAppStore.getState().eventLog[0].status).toBe("stopped");
  });

  it.each(["uncertain", "incomplete success", "missing outcome"])("never continues an %s trial", async (mode) => {
    await selectAll();
    fireEvent.change(screen.getByLabelText("Trial batch size"), { target: { value: "2" } });
    fireEvent.click(button("Preview recovery"));
    transport.mockImplementationOnce(async (_, options) => {
      const args = (options as { args: Batch }).args;
      if (mode === "missing outcome") return { exitCode: 0 };
      return mode === "uncertain" ? completion(args, "unknown", 2, 1) : completion(args, "success", 1);
    });
    fireEvent.click(button("Send trial batch (2)"));
    await screen.findByText("Recovery results");
    expect(screen.queryByRole("button", { name: /Send remaining/ })).toBeNull();
    expect(useAppStore.getState().eventLog[0].status).toBe("unknown");
    if (mode === "uncertain") {
      expect(screen.getByText(/2 accepted · 1 removed from DLQ · 2 pending removal/)).toBeTruthy();
      expect(useAppStore.getState().peekMessages.map((m) => m.sequenceNumber)).toEqual(["3", "2"]);
    }
    expect(calls()).toHaveLength(1);
  });
});
