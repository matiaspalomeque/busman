import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import type { Connection, PeekedMessage, QueueProperties } from "../../types";
import sendContract from "../../../contracts/send-message.json";
import { PeekedMessageSchema } from "../../schemas/ipc";
import { serializeMessage } from "../../utils/messageBody";
import { openResend } from "./messageActions";
import { SendMessageModal } from "./SendMessageModal";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
}));

const CONN: Connection = {
  id: "conn-1",
  name: "Test",
  connectionString:
    "Endpoint=sb://test.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=dGVzdA==",
  env: {},
};

const SESSION_MESSAGE: PeekedMessage = {
  messageId: "message-42",
  sequenceNumber: "42",
  sessionId: "session-42",
  body: { ok: true },
  subject: "subject",
  contentType: "application/json",
  correlationId: "correlation-42",
  partitionKey: "partition-42",
  traceParent: null,
  applicationProperties: { source: "test", retry: false, attempt: 3 },
  enqueuedTimeUtc: null,
  expiresAtUtc: null,
  _source: "Normal Queue: q1",
};

function queueProperties(name: string, requiresSession: boolean): QueueProperties {
  return {
    name,
    lockDuration: "PT1M",
    maxSizeInMegabytes: 1024,
    requiresDuplicateDetection: false,
    requiresSession,
    defaultMessageTimeToLive: "P14D",
    deadLetteringOnMessageExpiration: true,
    maxDeliveryCount: 10,
    enablePartitioning: false,
    enableBatchedOperations: true,
    status: "Active",
    autoDeleteOnIdle: null,
    forwardTo: null,
    forwardDeadLetteredMessagesTo: null,
    maxMessageSizeInKilobytes: null,
    sizeInBytes: 0,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    accessedAt: "2024-01-01T00:00:00Z",
    totalMessageCount: 0,
    activeMessageCount: 0,
    deadLetterMessageCount: 0,
    scheduledMessageCount: 0,
    transferMessageCount: 0,
    transferDeadLetterMessageCount: 0,
  };
}

function configureStore(requiresSession = false) {
  const store = useAppStore.getState();
  store.setConnections([CONN]);
  store.setActiveConnectionId(CONN.id);
  store.setExplorerQueue("q1");
  store.setEntityPropertiesState({ kind: "queue", data: queueProperties("q1", requiresSession) }, false, null);
  return store;
}

function inputFor(label: string): HTMLInputElement {
  const input = screen.getByText(label).parentElement?.querySelector("input");
  if (!(input instanceof HTMLInputElement)) throw new Error(`Missing input for ${label}`);
  return input;
}

describe("SendMessageModal", () => {
  beforeEach(() => {
    useAppStore.setState(useAppStore.getInitialState());
    localStorage.clear();
    mocks.invoke.mockReset().mockImplementation(async (_cmd, { args }) => ({
      exitCode: 0, elapsedMs: 2, result: {
        version: 1, runId: args.runId, startedAt: "start", finishedAt: "end", status: "success",
        counts: { sent: 1, settled: 0, sendUnconfirmed: 0, settlementUnconfirmed: 0, sources: {} },
      },
    }));
    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      "00000000-0000-0000-0000-000000000001" as `${string}-${string}-${string}-${string}-${string}`,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["Save as template", "Load template…"])("keeps the draft when Escape dismisses %s", (action) => {
    configureStore().setIsSendModalOpen(true);
    render(<SendMessageModal />);
    const body = screen.getByLabelText("Body") as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: "Work in progress" } });
    const trigger = () => screen.getByRole("button", { name: action });
    trigger().focus();
    fireEvent.click(trigger());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    expect(useAppStore.getState().isSendModalOpen).toBe(true);
    expect(body.value).toBe("Work in progress");
    expect(document.activeElement).toBe(trigger());
    fireEvent.keyDown(trigger(), { key: "Escape" });
    expect(useAppStore.getState().isSendModalOpen).toBe(false);
  });

  it("preserves a source message Session Id through resend and send", async () => {
    const store = configureStore();
    openResend(SESSION_MESSAGE, store);

    expect(useAppStore.getState().sendDraft).toMatchObject({ sessionId: "session-42" });

    render(<SendMessageModal />);
    fireEvent.click(screen.getByRole("button", { name: "Advanced properties" }));

    expect(inputFor("Session Id").value).toBe("session-42");

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("send_message", {
        args: {
          deadlineUnixMs: expect.any(Number),
          runId: expect.any(String),
          entityName: "q1",
          entityKind: "queue",
          connectionId: CONN.id,
          message: expect.objectContaining({
            sessionId: "session-42",
            applicationProperties: SESSION_MESSAGE.applicationProperties,
          }),
        },
      });
    });
  });

  it("keeps Session Id unset for a manual send without a draft", async () => {
    configureStore();
    render(<SendMessageModal />);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("send_message", {
        args: {
          deadlineUnixMs: expect.any(Number),
          runId: expect.any(String),
          entityName: "q1",
          entityKind: "queue",
          connectionId: CONN.id,
          message: expect.objectContaining({ sessionId: undefined }),
        },
      });
    });
  });

  it("blocks a cached session-required queue until Session Id is entered", async () => {
    configureStore(true);
    render(<SendMessageModal />);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("requires sessions");
    });
    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(inputFor("Session Id").value).toBe("");
  });

  it("queries an edited queue target and blocks it when it requires sessions", async () => {
    configureStore(false);
    mocks.invoke.mockResolvedValueOnce(queueProperties("q2", true));
    render(<SendMessageModal />);

    fireEvent.change(inputFor("Entity Name"), { target: { value: "q2" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("get_queue_properties", {
        args: { connectionId: CONN.id, queueName: "q2" },
      });
      expect(screen.getByRole("alert").textContent).toContain("requires sessions");
    });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("sends a legacy queue template to the topic currently shown in Send", async () => {
    const store = configureStore(false);
    store.setExplorerSubscription("events", "processor");
    localStorage.setItem("busman_message_templates", JSON.stringify([{
      id: "template", name: "Retry order", entityName: "old-queue", body: "retry", subject: "Order",
      applicationProperties: { BusmanReplayRunId: "previous", custom: 7 },
    }]));
    render(<SendMessageModal />);

    fireEvent.change(inputFor("Entity Name"), { target: { value: "edited-topic" } });
    fireEvent.click(screen.getByRole("button", { name: "Load template…" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry order" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("send_message", {
        args: {
          deadlineUnixMs: expect.any(Number),
          runId: expect.any(String),
          entityName: "edited-topic",
          entityKind: "topic",
          connectionId: CONN.id,
          message: expect.objectContaining({ body: "retry", subject: "Order", sessionId: undefined, applicationProperties: { custom: 7 } }),
        },
      });
    });
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("exports and sends identical binary bytes without the reserved marker", async () => {
    const input = {
      ...SESSION_MESSAGE, ...sendContract.message, bodyIsJson: false,
      applicationProperties: { BusmanReplayRunId: "other", order: 12 },
    };
    const binary = PeekedMessageSchema.parse(input);
    const exported = JSON.parse(serializeMessage(binary));
    expect(exported.bodyEncoding).toBe("base64");
    expect(Array.from(atob(exported.body), c => c.charCodeAt(0))).toEqual([255, 128, 6]);
    expect(PeekedMessageSchema.safeParse({ ...input, body: "/x==" }).success).toBe(false);
    expect(PeekedMessageSchema.safeParse({ ...input, bodyIsJson: true }).success).toBe(false);
    openResend(binary, configureStore());
    render(<SendMessageModal />);
    expect(screen.queryByRole("button", { name: "Format JSON" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledTimes(1));
    const { message } = mocks.invoke.mock.calls[0][1].args;
    expect(message).toMatchObject({ body: "/4AG", bodyEncoding: "base64", contentType: "application/octet-stream" });
    expect(message.applicationProperties).toEqual({ order: 12 });
    expect(message.messageId).not.toBe(binary.messageId);
  });

  it("blocks a retry after losing the send acknowledgment and journals the identifier", async () => {
    mocks.invoke.mockRejectedValueOnce(new Error("worker timed out"));
    configureStore();
    render(<SendMessageModal />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Delivery unconfirmed");
    const { args } = mocks.invoke.mock.calls[0][1];
    const entry = useAppStore.getState().eventLog[0];
    expect(entry).toMatchObject({ id: args.runId, status: "unknown", scope: { messageId: args.message.messageId, destination: "q1" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("unknown outcome"));
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().eventLog).toHaveLength(1);
  });

  it("leaves a pre-dispatch rejection retryable", async () => {
    mocks.invoke.mockResolvedValueOnce({ exitCode: -1, elapsedMs: 0, errorMessage: "queue requires a session" });
    configureStore();
    render(<SendMessageModal />);
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toContain("queue requires a session");
    expect(useAppStore.getState().eventLog[0].status).toBe("error");
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
    expect(mocks.invoke).toHaveBeenCalledTimes(2);
  });

  it("preserves JSON number tokens when formatting and sending a browsed copy", async () => {
    const original = '{"id":9007199254740993,"amount":1.2300e+30}';
    openResend({ ...SESSION_MESSAGE, body: original, bodyIsJson: true }, configureStore());
    render(<SendMessageModal />);
    expect((screen.getByLabelText("Body") as HTMLTextAreaElement).value).toBe(original);
    fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("send_message", {
      args: expect.objectContaining({ message: expect.objectContaining({
        body: '{\n  "id": 9007199254740993,\n  "amount": 1.2300e+30\n}',
      }) }),
    }));
  });
});
