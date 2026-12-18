import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import { MAX_LOADED_BYTES, messageBytes } from "../../store/messageSlice";
import type { PeekedMessage } from "../../types";
import { Toolbar } from "./Toolbar";
import { EventLog } from "./EventLog";
import { loadOperationJournal } from "../../store/operationJournal";
import { save } from "@tauri-apps/plugin-dialog";

vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));

const mocks = vi.hoisted(() => ({ runOperation: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("../../hooks/useConnections", () => ({
  useConnections: () => ({
    setActive: vi.fn(),
  }),
}));

vi.mock("../../hooks/useScript", () => ({
  useScript: () => ({
    runOperation: mocks.runOperation,
    stop: vi.fn(),
  }),
}));

const CONN = {
  id: "conn-1",
  name: "Test",
  connectionString: "Endpoint=sb://test.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=dGVzdA==",
  env: {},
};

const mockInvoke = vi.mocked(invoke);

function peekedMessage(messageId: string, sequenceNumber: string, source: string): PeekedMessage {
  return {
    messageId,
    sequenceNumber,
    body: {},
    subject: null,
    contentType: null,
    correlationId: null,
    partitionKey: null,
    traceParent: null,
    applicationProperties: null,
    enqueuedTimeUtc: null,
    expiresAtUtc: null,
    _source: source,
  };
}

function peekResult(messages: PeekedMessage[]) {
  return { messages };
}

describe("Toolbar", () => {
  beforeEach(() => {
    mocks.runOperation.mockReset();
    mockInvoke.mockReset();
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().setConnections([CONN]);
    useAppStore.getState().setActiveConnectionId(CONN.id);
  });

  it.each(["Drain / delete messages", "Replay", "Republish"])("records an actionable rejected %s without leaving a running entry", async (action) => {
    if (action === "Republish") useAppStore.getState().setExplorerSubscription("billing", "processor");
    else useAppStore.getState().setExplorerQueue("orders");
    mocks.runOperation.mockRejectedValueOnce(new Error("Check the earlier unknown outcome in Event Log"));
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0]).toMatchObject({ status: "error", errorMessage: expect.stringContaining("unknown outcome") }));
    expect(useAppStore.getState().isRunning).toBe(false);
  });

  it("warns before replaying a production DLQ without asking for the queue name", async () => {
    const state = useAppStore.getState();
    state.setConnections([{ ...CONN, environment: "prod" }]);
    state.setExplorerQueue("orders");
    mocks.runOperation.mockResolvedValue({ exitCode: 0 });
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Replay" }));
    expect(screen.getByText(/all DLQ messages from "orders"/)).toBeTruthy();
    expect(screen.getByText("PRODUCTION · Test · test.servicebus.windows.net")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(mocks.runOperation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(mocks.runOperation).toHaveBeenCalledWith("move_messages",
      { connectionId: CONN.id, sourceQueue: "orders", destQueue: "orders", mode: "dlq" }, expect.anything());
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
  });

  it.each(["Replay", "Republish"])("keeps %s disabled on read-only production profiles", (action) => {
    const state = useAppStore.getState();
    state.setConnections([{ ...CONN, environment: "prod", readOnly: true }]);
    if (action === "Replay") state.setExplorerQueue("orders");
    else state.setExplorerSubscription("events", "billing");
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    expect(screen.getByRole<HTMLButtonElement>("menuitem", { name: action }).disabled).toBe(true);
  });

  it("confirms a production drain without typing the queue name", () => {
    const state = useAppStore.getState();
    state.setConnections([{ ...CONN, environment: "prod" }]);
    state.setExplorerQueue("orders");
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Drain / delete messages" }));
    const confirm = screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText(/PRODUCTION · Test/)).toBeTruthy();
    expect(confirm.disabled).toBe(false);
    expect(mocks.runOperation).not.toHaveBeenCalled();
  });

  it.each(["Drain / delete messages", "Replay", "Republish"])("runs %s directly when confirmations are off", async (action) => {
    useAppStore.setState({ confirmOperations: false });
    const store = useAppStore.getState();
    store.setConnections([{ ...CONN, environment: "prod" }]);
    if (action === "Republish") store.setExplorerSubscription("billing", "processor");
    else store.setExplorerQueue("orders");
    mocks.runOperation.mockResolvedValue({ exitCode: 0 });
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: action }));
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(mocks.runOperation).toHaveBeenCalledOnce();
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
  });

  it("carries the confirmed subscription DLQ and topic into the visible result and exported journal", async () => {
    const state = useAppStore.getState();
    state.setConnections([{ ...CONN, environment: "prod" }]);
    state.setExplorerSubscription("events", "billing");
    state.setPeekMode("normal");
    mocks.runOperation.mockResolvedValue({ exitCode: 0 });
    vi.mocked(save).mockResolvedValueOnce("history.json");
    render(<><Toolbar /><EventLog /></>);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Republish" }));
    expect(screen.getByText(/from subscription "events\/billing" to topic "events".*fan out/)).toBeTruthy();
    expect(screen.getByText(/PRODUCTION · Test/)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(mocks.runOperation).toHaveBeenCalledWith("republish_subscription_dlq",
      { connectionId: CONN.id, topicName: "events", subscriptionName: "billing" }, expect.objectContaining({ runId: expect.any(String) }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
    fireEvent.click(screen.getByRole("button", { name: /^Event Log/ }));
    fireEvent.click(screen.getByRole("button", { name: "View result" }));
    expect(screen.getByText("Source: Dead-letter queue")).toBeTruthy();
    expect(screen.getByText("Destination: events")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Export history" }));
    await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith("write_json_file", expect.anything()));
    const exported = mockInvoke.mock.calls.find(([cmd]) => cmd === "write_json_file")![1] as { content: string };
    expect(JSON.parse(exported.content).entries[0].scope).toEqual({ connectionId: CONN.id, mode: "dlq", destination: "events" });
  });

  it("retains the oldest unreviewed transfer after 500 reads, reload and a blocked attempt", async () => {
    const state = useAppStore.getState();
    const event = { time: new Date().toISOString(), namespace: "test", entity: "q1", entityType: "Queue" as const };
    state.setExplorerQueue("orders");
    const reads = Array.from({ length: 499 }, (_, id) => ({ ...event, id: String(id), operation: "Browse" as const, status: "success" as const }));
    useAppStore.setState({ eventLog: [...reads, { ...event, id: "pending", operation: "Move", status: "unknown",
      scope: { connectionId: CONN.id, destination: "other", mode: "normal" } }] });
    render(<Toolbar />);
    mockInvoke.mockResolvedValueOnce(peekResult([]));
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
    const { entries } = loadOperationJournal();
    expect(entries[entries.length - 1]?.id).toBe("pending");
    act(() => useAppStore.setState({ eventLog: entries }));
    function drain() {
      fireEvent.click(screen.getByRole("button", { name: /More/ }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Drain / delete messages" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    }
    drain();
    await waitFor(() => expect(useAppStore.getState().lastBrowseError).toContain("unknown outcome"));
    expect(mocks.runOperation).not.toHaveBeenCalled();
    expect(useAppStore.getState().eventLog).toEqual(entries);
    act(() => state.reconcileOperation("pending"));
    mocks.runOperation.mockResolvedValue({ exitCode: 0 });
    drain();
    await waitFor(() => expect(mocks.runOperation).toHaveBeenCalledOnce());
  });

  it("hides entity actions until an entity is selected", () => {
    render(<Toolbar />);

    expect(screen.queryByRole("button", { name: /More/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Browse" })).toBeNull();
  });

  it("shows Manage Rules for subscriptions and opens the modal", () => {
    useAppStore.getState().setExplorerSubscription("billing", "processor");

    render(<Toolbar />);

    const moreButton = screen.getByRole("button", { name: /More/ }) as HTMLButtonElement;
    expect(moreButton.disabled).toBe(false);
    expect(moreButton.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(moreButton);
    expect(moreButton.getAttribute("aria-expanded")).toBe("true");

    const manageRulesButton = screen.getByRole("menuitem", { name: "Manage Rules" }) as HTMLButtonElement;
    expect(manageRulesButton.disabled).toBe(false);

    fireEvent.click(manageRulesButton);

    expect(useAppStore.getState().isSubscriptionRulesModalOpen).toBe(true);
  });

  it("requests the initial Both page once and stores independent source cursors", async () => {
    useAppStore.getState().setExplorerQueue("orders");
    mockInvoke.mockResolvedValueOnce(
      peekResult(
        [
          peekedMessage("normal-10", "10", "Normal Queue: orders"),
          peekedMessage("dlq-500", "500", "Dead Letter Queue: orders"),
        ]
      )
    );

    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    expect(mockInvoke).toHaveBeenCalledWith("peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "both", ""],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });
    await waitFor(() => {
      const state = useAppStore.getState();
      expect(state.peekMessages.map((message) => message.messageId)).toEqual(["normal-10", "dlq-500"]);
      expect(state.lastPeekNormalMaxSeqNum).toBe("10");
      expect(state.lastPeekDlqMaxSeqNum).toBe("500");
    });
  });

  it("loads repeated Both pages from independent normal and DLQ cursors", async () => {
    useAppStore.getState().setExplorerQueue("orders");
    useAppStore.getState().setPeekResults(
      [
        peekedMessage("normal-10", "10", "Normal Queue: orders"),
        peekedMessage("dlq-500", "500", "Dead Letter Queue: orders"),
      ]
    );
    mockInvoke
      .mockResolvedValueOnce(
        peekResult([peekedMessage("normal-11", "11", "Normal Queue: orders")])
      )
      .mockResolvedValueOnce(
        peekResult([peekedMessage("dlq-501", "501", "Dead Letter Queue: orders")])
      )
      .mockResolvedValueOnce(
        peekResult([peekedMessage("normal-12", "12", "Normal Queue: orders")])
      )
      .mockResolvedValueOnce(
        peekResult([peekedMessage("dlq-502", "502", "Dead Letter Queue: orders")])
      );

    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(mockInvoke).toHaveBeenNthCalledWith(1, "peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "normal", "11"],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "dlq", "501"],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });

    await waitFor(() => {
      expect((screen.getByRole("button", { name: "Load More" }) as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(4));
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "normal", "12"],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "dlq", "502"],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });

    await waitFor(() => {
      const state = useAppStore.getState();
      expect(state.peekMessages.map((message) => message.messageId)).toEqual([
        "normal-10",
        "dlq-500",
        "normal-11",
        "dlq-501",
        "normal-12",
        "dlq-502",
      ]);
      expect(state.lastPeekNormalMaxSeqNum).toBe("12");
      expect(state.lastPeekDlqMaxSeqNum).toBe("502");
    });
  });

  it.each([
    { action: "Browse", reset: "reselecting the queue" },
    { action: "Load More", reset: "reselecting the queue" },
    { action: "Load More", reset: "clearing the results" },
  ])("discards a pending $action after $reset", async ({ action, reset }) => {
    const store = useAppStore.getState();
    store.setExplorerQueue("orders");
    store.setPeekMode("both");
    store.setPeekResults([peekedMessage("normal-1", "1", "Normal Queue: orders")], ["dlq"]);

    const page = peekResult([peekedMessage("normal-2", "2", "Normal Queue: orders")]);
    let finishRead!: () => void;
    const pending = new Promise<void>((resolve) => { finishRead = resolve; });
    mockInvoke.mockImplementationOnce(async () => {
      await pending;
      if (action === "Load More") throw new Error("DLQ read failed");
      return page;
    }).mockResolvedValueOnce(page);

    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    act(() => {
      if (reset === "clearing the results") store.clearPeekResults();
      else {
        store.setExplorerQueue("billing");
        store.setExplorerQueue("orders");
      }
    });
    await act(async () => finishRead());

    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState()).toMatchObject({
      hasBrowsed: false,
      peekMessages: [],
      lastPeekNormalMaxSeqNum: null,
      lastPeekDlqMaxSeqNum: null,
      lastBrowseError: null,
      eventLog: [expect.objectContaining({ status: "stopped" })],
    });
  });

  it("loads a DLQ record deferred by the shared frame before more Normal records fill the view", async () => {
    useAppStore.getState().setExplorerQueue("orders");
    const normal = peekedMessage("normal-1", "1", "Normal Queue: orders");
    const dlq = peekedMessage("dlq-501", "501", "Dead Letter Queue: orders");
    mockInvoke.mockImplementation(async (_command, payload) => {
      const { argv } = (payload as { args: { argv: string[] } }).args;
      if (argv[3] === "both") return { messages: [normal], truncatedSources: ["dlq"] };
      if (argv[3] === "dlq") return peekResult([dlq]);
      return peekResult([peekedMessage("normal-2", "2", "Normal Queue: orders")]);
    });
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    fireEvent.click(screen.getByRole("button", { name: "Browse" }));
    await waitFor(() => expect(useAppStore.getState().peekMessages).toHaveLength(1));
    // Exactly one DLQ record still fits. Keep the regression fixture small.
    useAppStore.setState({ loadedMessageBytes: MAX_LOADED_BYTES - messageBytes(dlq) });
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
    const state = useAppStore.getState();
    expect(state.peekMessages.map((message) => message.messageId)).toEqual(["normal-1", "dlq-501"]);
    expect([state.lastPeekNormalMaxSeqNum, state.lastPeekDlqMaxSeqNum]).toEqual(["1", "501"]);
    expect(state.messageBudgetReached).toBe(true);
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });

  it("increments a large cursor exactly and skips a source already at i64 max", async () => {
    useAppStore.getState().setExplorerQueue("orders");
    useAppStore.getState().setPeekResults(
      [
        peekedMessage("normal-large", "9007199254740993", "Normal Queue: orders"),
        peekedMessage("dlq-max", "9223372036854775807", "Dead Letter Queue: orders"),
      ]
    );
    mockInvoke.mockResolvedValueOnce(
      peekResult(
        [peekedMessage("normal-partition", "9288674231451771", "Normal Queue: orders")]
      )
    );

    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(1));
    expect(mockInvoke).toHaveBeenCalledWith("peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "normal", "9007199254740994"],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });
    await waitFor(() => {
      const state = useAppStore.getState();
      expect(state.lastPeekNormalMaxSeqNum).toBe("9288674231451771");
      expect(state.lastPeekDlqMaxSeqNum).toBe("9223372036854775807");
    });
  });

  it("keeps the oversized DLQ error and advances Normal on the same Load More", async () => {
    const store = useAppStore.getState();
    store.setExplorerQueue("orders");
    store.setPeekMode("both");
    store.setPeekResults([peekedMessage("normal-1", "1", "Normal Queue: orders")], ["dlq"]);
    const sizeError = "message 501 in Dead Letter Queue: orders needs 68157886 encoded bytes, exceeding the browse limit of 67108864 bytes";
    mockInvoke.mockRejectedValueOnce(new Error(sizeError))
      .mockResolvedValueOnce(peekResult([peekedMessage("normal-2", "2", "Normal Queue: orders")]));
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("error"));
    const state = useAppStore.getState();
    expect(state.peekMessages.map((row) => row.messageId)).toEqual(["normal-1", "normal-2"]);
    expect([state.lastPeekNormalMaxSeqNum, state.lastPeekDlqMaxSeqNum]).toEqual(["2", null]);
    expect(state.lastBrowseError).toContain(sizeError);
    expect(state.eventLog[0].errorMessage).toBe(state.lastBrowseError);
    expect(state.truncatedPeekSources).toEqual(["dlq"]);
  });

  it.each([
    { first: "Operation cancelled.", calls: 1, error: "DLQ: Operation cancelled." },
    { first: "DLQ read failed", calls: 2, error: "DLQ: DLQ read failed\nNormal: Normal read failed" },
  ])("finishes Both after $calls source reads when the first reports $first", async ({ first, calls, error }) => {
    const store = useAppStore.getState();
    store.setExplorerQueue("orders");
    store.setPeekMode("both");
    store.setPeekResults([peekedMessage("normal-1", "1", "Normal Queue: orders")], ["dlq"]);
    mockInvoke.mockRejectedValueOnce(first).mockRejectedValueOnce("Normal read failed");
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("error"));
    expect(mockInvoke).toHaveBeenCalledTimes(calls);
    expect(useAppStore.getState().lastBrowseError).toBe(error);
  });

  it("retains a fitting record from the other source when the interrupted source cannot fit", async () => {
    const store = useAppStore.getState();
    store.setExplorerQueue("orders");
    store.setPeekMode("both");
    const normal = peekedMessage("normal-2", "2", "Normal Queue: orders");
    const dlq = { ...peekedMessage("dlq-501", "501", "Dead Letter Queue: orders"), body: "x".repeat(200) };
    store.setPeekResults([peekedMessage("normal-1", "1", "Normal Queue: orders")], ["dlq"]);
    useAppStore.setState({ loadedMessageBytes: MAX_LOADED_BYTES - messageBytes(normal) - 1 });
    mockInvoke.mockResolvedValueOnce(peekResult([dlq])).mockResolvedValueOnce(peekResult([normal]));
    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
    const state = useAppStore.getState();
    expect(state.peekMessages.map((record) => record.messageId)).toEqual(["normal-1", "normal-2"]);
    expect([state.lastPeekNormalMaxSeqNum, state.lastPeekDlqMaxSeqNum]).toEqual(["2", null]);
    expect(state.messageBudgetReached).toBe(true);
  });

  it("rechecks an initially empty Both source without resetting the other cursor", async () => {
    useAppStore.getState().setExplorerQueue("orders");
    useAppStore.getState().setPeekResults([
      peekedMessage("normal-10", "10", "Normal Queue: orders"),
    ]);
    mockInvoke
      .mockResolvedValueOnce(
        peekResult([peekedMessage("normal-11", "11", "Normal Queue: orders")])
      )
      .mockResolvedValueOnce(
        peekResult([peekedMessage("dlq-500", "500", "Dead Letter Queue: orders")])
      );

    render(<Toolbar />);
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    fireEvent.click(screen.getByRole("button", { name: "Load More" }));

    await waitFor(() => expect(mockInvoke).toHaveBeenCalledTimes(2));
    expect(mockInvoke).toHaveBeenNthCalledWith(1, "peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "normal", "11"],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "peek_messages", {
      args: {
        argv: ["queue", "orders", "100", "dlq", ""],
        connectionId: CONN.id,
        runId: expect.any(String),
      },
    });

    await waitFor(() => {
      const state = useAppStore.getState();
      expect(state.peekMessages.map((message) => message.messageId)).toEqual([
        "normal-10",
        "normal-11",
        "dlq-500",
      ]);
      expect(state.lastPeekNormalMaxSeqNum).toBe("11");
      expect(state.lastPeekDlqMaxSeqNum).toBe("500");
    });
  });
});
