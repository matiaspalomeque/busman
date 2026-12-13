import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import type { Connection, PeekedMessage } from "../../types";
import { messageOperationKey } from "../../utils/messageOperation";
import { MessageGrid } from "./MessageGrid";
import { ConnectionSelector } from "./ConnectionSelector";
import { AtomicOperationBanner, OperationStatusTray } from "./OperationStatus";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import fixture from "../../../contracts/operation-outcome.json";
import { OperationOutcomeSchema } from "../../schemas/operation";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn() }));

const CONN: Connection = {
  id: "conn-1",
  name: "Test",
  connectionString: "Endpoint=sb://test.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=dGVzdA==",
  env: {},
};

function message(sequenceNumber: string, source: string): PeekedMessage {
  return {
    messageId: `msg-${sequenceNumber}`,
    sequenceNumber,
    body: { ok: true },
    subject: null,
    contentType: "application/json",
    correlationId: null,
    partitionKey: null,
    traceParent: null,
    applicationProperties: null,
    enqueuedTimeUtc: "2026-01-01T00:00:00.000Z",
    expiresAtUtc: null,
    deadLetterReason: source.startsWith("Dead Letter") ? "failed" : null,
    deadLetterErrorDescription: null,
    _source: source,
  };
}

describe("MessageGrid", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    const store = useAppStore.getState();
    store.setConnections([CONN]);
    store.setActiveConnectionId(CONN.id);
    store.setExplorerQueue("q1");
  });

  it("filters saved profiles by environment and activates only the requested connection", async () => {
    const connections = [
      { ...CONN, environment: "dev" },
      { ...CONN, id: "second", name: "Live", environment: "prod", readOnly: true },
    ];
    useAppStore.setState(useAppStore.getInitialState());
    useAppStore.getState().setConnections(connections);
    vi.mocked(invoke).mockClear();
    render(<MessageGrid />);

    expect(screen.getByRole("heading", { name: "Select a connection" })).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: /Search connections/ }), { target: { value: "PROD" } });
    expect(screen.queryByText("Test")).toBeNull();
    expect(invoke).not.toHaveBeenCalled();

    vi.mocked(invoke).mockResolvedValueOnce({ connections, activeConnectionId: "second" });
    fireEvent.click(screen.getByRole("button", { name: /Live/ }));
    await waitFor(() => expect(useAppStore.getState().activeConnectionId).toBe("second"));
    expect(invoke).toHaveBeenCalledWith("set_active_connection", { id: "second" });
  });

  it("clears the connection search before Escape closes the picker and restores focus", () => {
    render(<ConnectionSelector />);
    const trigger = screen.getByRole("button", { name: "Test" });
    fireEvent.click(trigger);
    const search = screen.getByRole("textbox", { name: /Search connections/ });
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: "missing" } });
    expect(screen.queryByRole("menuitem")).toBeNull();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByRole("menuitem", { name: "Test" })).toBeTruthy();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("shows an empty browse result without relying on a persisted filename", () => {
    const store = useAppStore.getState();
    expect(store.hasBrowsed).toBe(false);
    store.setPeekResults([]);

    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);

    expect(useAppStore.getState().hasBrowsed).toBe(true);
    expect(screen.getByText("No messages returned from the selected source.")).toBeTruthy();
  });

  it("shows the partial-page notice only for interrupted sources in the selected mode", () => {
    const store = useAppStore.getState();
    store.setPeekMode("both");
    store.setPeekResults([message("1", "Normal Queue: q1")], ["dlq"]);
    render(<MessageGrid />);
    expect(screen.getByText(/Page size limit reached \(DLQ\)/)).toBeTruthy();

    act(() => store.setPeekMode("normal"));
    expect(screen.queryByText(/Page size limit reached/)).toBeNull();

    act(() => store.setPeekMode("dlq"));
    expect(screen.getByText(/Page size limit reached \(DLQ\)/)).toBeTruthy();
  });

  it("exports JSON as its original value and plain text as a string", async () => {
    const raw = '{"id":9007199254740993,"amount":1.250e400,"id":-0}';
    const json = { ...message("1", "Normal Queue: q1"), body: raw, bodyIsJson: true };
    const text = { ...message("2", "Normal Queue: q1"), body: "plain text", bodyIsJson: false };
    useAppStore.getState().setPeekResults([json, text]);
    vi.mocked(save).mockResolvedValueOnce("orders.json");
    render(<MessageGrid />);
    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("write_json_file", {
      path: "orders.json", content: expect.stringContaining(raw),
    }));
    const args = vi.mocked(invoke).mock.lastCall?.[1] as { content: string };
    expect(JSON.parse(args.content)).toMatchObject([{ messageId: json.messageId, body: { id: -0 } }, { body: "plain text" }]);
    expect(args.content).not.toContain("bodyIsJson");
  });

  it("reuses named searches in this profile, restores column filters and exports all matching pages", async () => {
    const store = useAppStore.getState();
    const rows = Array.from({ length: 30 }, (_, i) => ({
      ...message(String(i + 1), "Normal Queue: q1"), applicationProperties: { team: i < 28 ? "blue" : "red" },
    }));
    store.setPeekResults(rows);
    store.setGridPageSize(25);
    store.setGridPage(2);
    render(<MessageGrid />);
    const button = (name: string | RegExp) => screen.getByRole("button", { name });
    const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(button("Advanced filters"));
    change("Message Id", "msg-");
    fireEvent.click(button("+ Add condition"));
    change("Property name", "team");
    change("Value", "blue");
    fireEvent.click(screen.getByText("Saved searches", { selector: "summary" }));
    change("Search name", "Blue team");
    fireEvent.click(button("Save search"));
    fireEvent.click(button("Apply filters"));
    expect(useAppStore.getState().gridPage).toBe(1);
    expect(screen.getByDisplayValue("msg-")).toBeTruthy();
    expect(screen.queryByText("msg-26")).toBeNull();
    vi.mocked(save).mockResolvedValueOnce("orders-filtered.json");
    fireEvent.click(button("Export matches (28)"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("write_json_file", {
      path: "orders-filtered.json", content: expect.stringContaining("msg-28"),
    }));
    const args = vi.mocked(invoke).mock.lastCall?.[1] as { content: string };
    expect(JSON.parse(args.content)).toHaveLength(28);
    expect(args.content).not.toContain("msg-29");
    expect(button("Export JSON")).toBeTruthy();

    act(() => { store.setExplorerQueue("another"); store.setPeekResults(rows); });
    fireEvent.click(button("Advanced filters"));
    fireEvent.click(screen.getByText("Saved searches", { selector: "summary" }));
    change("Saved searches", "Blue team");
    fireEvent.click(button("Apply filters"));
    expect(button("Export matches (28)")).toBeTruthy();
    act(() => {
      store.setConnections([CONN, { ...CONN, id: "other" }]);
      store.setActiveConnectionId("other");
      store.setExplorerQueue("q1");
      store.setPeekResults(rows);
    });
    fireEvent.click(button("Advanced filters"));
    expect(screen.queryByRole("option", { name: "Blue team" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    localStorage.removeItem("busman.investigations.v1.grid." + CONN.id);
  });

  it("keeps the grid visible and renders pending message rows as loading rows", () => {
    const pending = message("42", "Dead Letter Queue: q1");
    const available = message("43", "Dead Letter Queue: q1");
    const pendingKey = messageOperationKey(pending);
    expect(pendingKey).toBeTruthy();

    const store = useAppStore.getState();
    store.setPeekResults([pending, available]);
    store.startMessageOperation(pendingKey!, {
      runId: "run-1",
      operation: "ReplayMessage",
      startedAt: "2026-01-01T00:00:00.000Z",
    });
    store.startOperationRun("run-1", "atomic");

    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);

    expect(screen.getByText("1 message operation running")).toBeTruthy();
    expect(screen.getByText(/Replaying/)).toBeTruthy();
    expect(screen.queryByText("msg-42")).toBeNull();
    expect(screen.getByText("msg-43")).toBeTruthy();

    fireEvent.click(screen.getByText(/Replaying/).closest("tr")!);
    expect(useAppStore.getState().selectedMessage).toBeNull();

    fireEvent.click(screen.getByText("msg-43"));
    expect(useAppStore.getState().selectedMessage?.messageId).toBe("msg-43");

    fireEvent.keyDown(screen.getByText("msg-43").closest("tr")!, { key: "Enter" });
    expect(useAppStore.getState().selectedMessage).toBeNull();
  });

  it("keeps the message grid mounted while a bulk operation runs and shows its result until dismissed", () => {
    const available = message("43", "Dead Letter Queue: q1");
    const store = useAppStore.getState();
    store.setPeekResults([available]);
    store.addEventLogEntry({
      id: "bulk-run-1",
      time: "2026-01-01T00:00:00.000Z",
      namespace: "test",
      entity: "q1",
      entityType: "Queue",
      operation: "Replay",
      status: "running",
    });
    store.setRunning(true, "bulk-run-1", "bulk");
    store.setProgress({ text: "Localized progress without numeric parsing", elapsedMs: 3_000,
      counts: { sent: 12, settled: 12, sendUnconfirmed: 0, settlementUnconfirmed: 0, sources: {} } });

    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);

    expect(screen.getByText("msg-43")).toBeTruthy();
    expect(screen.getByText("Replay in progress")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();

    act(() => {
      useAppStore.getState().setRunning(false);
      useAppStore.getState().updateEventLogEntry("bulk-run-1", "success");
    });

    expect(screen.getByText("msg-43")).toBeTruthy();
    expect(screen.getByText("OK")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText("OK")).toBeNull();
  });

  function startReplay() {
    const store = useAppStore.getState();
    store.setPeekResults([]);
    store.addEventLogEntry({ id: "replay-run", time: new Date().toISOString(), namespace: "test",
      entity: "q1", entityType: "Queue", operation: "Replay", status: "running" });
    store.startOperationRun("replay-run", "bulk");
    store.setRunning(true, "replay-run", "bulk");
    return store;
  }

  it.each(["Receive", "Replay", "Move", "Republish"] as const)("keeps in-flight acknowledgments out of running %s warnings", (operation) => {
    const store = startReplay();
    useAppStore.setState((state) => ({ eventLog: state.eventLog.map((entry) => ({ ...entry, operation })) }));
    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    for (const pending of [3, 0, 5, 0]) {
      act(() => store.setProgress({ text: "", elapsedMs: 10_000,
        counts: { sent: 12, settled: 12, sendUnconfirmed: pending, settlementUnconfirmed: pending, sources: {} } }));
      expect(screen.getByText(operation === "Receive" ? "Confirmed removed: 12" : "Confirmed sent: 12 · Removed: 12")).toBeTruthy();
      expect(screen.queryByText(/unconfirmed|could not be confirmed|retrying|duplicates/i)).toBeNull();
    }
  });

  it("shows a fast operation result even when it finishes before the next render", () => {
    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    act(() => {
      const store = startReplay();
      store.recordOperationOutcome("replay-run", OperationOutcomeSchema.parse({ ...fixture, runId: "replay-run" }));
      store.finishOperationRun("replay-run");
      store.setRunning(false);
    });
    expect(screen.getByText("Outcome unknown")).toBeTruthy();
    expect(screen.getByText(/Up to 1 removal could not be confirmed/)).toBeTruthy();
  });

  it("keeps a completed result and its dismissal across remounts", () => {
    const store = startReplay();
    const view = render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    act(() => {
      store.recordOperationOutcome("replay-run", OperationOutcomeSchema.parse({ ...fixture, runId: "replay-run" }));
      store.finishOperationRun("replay-run");
      store.setRunning(false);
    });
    view.unmount();
    const remount = render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    expect(screen.getByText("Outcome unknown")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    remount.unmount();
    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    expect(screen.queryByText("Outcome unknown")).toBeNull();
  });

  it("explains stopped Receive counts without send or destination warnings", () => {
    const store = startReplay();
    useAppStore.setState((state) => ({ eventLog: state.eventLog.map((entry) => ({ ...entry, operation: "Receive" as const })) }));
    render(<OperationStatusTray />);
    act(() => {
      store.recordOperationOutcome("replay-run", OperationOutcomeSchema.parse({ ...fixture, runId: "replay-run", errorCode: "cancelled", errorMessage: "complete message error: context canceled",
        counts: { sent: 0, settled: 12204, sendUnconfirmed: 0, settlementUnconfirmed: 3, sources: {} } }));
      store.finishOperationRun("replay-run");
      store.setRunning(false);
    });
    const tray = screen.getByRole("status");
    expect(within(tray).getByText("Stopped · review needed")).toBeTruthy();
    expect(within(tray).getByText("Confirmed removed: 12,204")).toBeTruthy();
    expect(within(tray).getByText("Up to 3 removals could not be confirmed. Check the source queue before running this again.")).toBeTruthy();
    expect(within(tray).queryByText(/sent|sends|destination|duplicates/i)).toBeNull();
    expect(within(tray).getByText("complete message error: context canceled").closest("details")?.open).toBe(false);
  });

  it.each([false, true])("shows a requested stop clearly with uncertain work: %s", async (uncertain) => {
    const store = startReplay();
    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop" })));
    expect(invoke).toHaveBeenCalledWith("stop_current_operation", { runId: "replay-run" });
    expect(screen.queryByText("Running…")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Stopping…" }).disabled).toBe(true);
    expect(screen.getByText("Finishing work already started. No new messages will be processed.")).toBeTruthy();
    expect(useAppStore.getState().isRunning).toBe(true);

    const errorMessage = "move stopped after 30745 confirmed messages: send message batch error: context canceled";
    const outcome = OperationOutcomeSchema.parse({ ...fixture, runId: "replay-run", status: uncertain ? "unknown" : "stopped",
      errorCode: "cancelled", errorMessage,
      counts: { sent: 30745, settled: 30745, sendUnconfirmed: uncertain ? 3 : 0, settlementUnconfirmed: 0, sources: {} } });
    act(() => {
      store.recordOperationOutcome("replay-run", outcome);
      store.updateEventLogEntry("replay-run", outcome.status, errorMessage);
      store.finishOperationRun("replay-run");
      store.setRunning(false);
    });
    const tray = screen.getByRole("status");
    expect(within(tray).getByText(uncertain ? "Stopped · review needed" : "Stopped")).toBeTruthy();
    expect(within(tray).queryByRole("alert")).toBeNull();
    expect(within(tray).getByText(errorMessage).closest("details")?.open).toBe(false);
    if (uncertain) {
      expect(within(tray).getByText(/Up to 3 sends could not be confirmed/)).toBeTruthy();
      expect(within(tray).getAllByText(/before retrying/)).toHaveLength(1);
      expect(within(tray).queryByText(/0 removals/)).toBeNull();
    } else {
      expect(within(tray).queryByText(/before retrying/)).toBeNull();
    }
  });

  it.each(["error", "unknown"] as const)("does not present a genuine %s outcome as a requested stop", (status) => {
    const store = startReplay();
    render(<><AtomicOperationBanner /><MessageGrid /><OperationStatusTray /></>);
    const errorMessage = "Service Bus connection lost";
    const outcome = OperationOutcomeSchema.parse({ ...fixture, runId: "replay-run", status,
      errorCode: status === "unknown" ? "broker_acknowledgment_unknown" : "operation_failed", errorMessage });
    act(() => {
      store.recordOperationOutcome("replay-run", outcome);
      store.updateEventLogEntry("replay-run", status, errorMessage);
      store.finishOperationRun("replay-run");
      store.setRunning(false);
    });
    expect(screen.getByText(status === "unknown" ? "Outcome unknown" : "Error")).toBeTruthy();
    expect(screen.queryByText(/^Stopped/)).toBeNull();
    if (status === "error") {
      expect(within(screen.getByRole("alert")).getByText(errorMessage).closest("details")).toBeNull();
    }
  });
});
