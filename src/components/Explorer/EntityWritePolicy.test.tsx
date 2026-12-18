import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import { CreateEntityModal } from "./CreateEntityModal";
import { DeleteEntityDialog, requestEntityDelete } from "./DeleteEntityDialog";
import { SessionStateModal } from "./SessionStateModal";
import { Sidebar } from "./Sidebar";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const profile = { id: "one", name: "Primary", environment: "prod", connectionString: "Endpoint=sb://orders.servicebus.windows.net/;", env: {} };
const session = { connectionId: profile.id, queueName: "orders", sessionId: "order-42" };
const sessionState = { encoding: "base64", stateBase64: "AP8=", byteLength: 2, hasState: true };
const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  useAppStore.setState(useAppStore.getInitialState());
  useAppStore.getState().setConnections([profile]);
  useAppStore.getState().setActiveConnectionId(profile.id);
});

it("hides create and all delete controls when an existing profile becomes read-only", () => {
  const entityList = {
    entities: { queues: ["orders"], topics: { billing: ["processor"] } },
    entitiesLoading: false, entitiesError: null,
    refreshEntities: vi.fn(), refreshAllCounts: vi.fn(), refreshEntityCount: vi.fn(),
  };
  render(<Sidebar entityList={entityList} />);
  expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(3);
  act(() => useAppStore.getState().setConnections([{ ...profile, readOnly: true }]));
  expect(screen.queryByRole("button", { name: "Create new entity" })).toBeNull();
  expect(screen.queryAllByRole("button", { name: "Delete" })).toHaveLength(0);
  fireEvent.click(button("orders"));
  expect(useAppStore.getState().explorerSelection.queueName).toBe("orders");
  fireEvent.click(button("Refresh entities"));
  expect(entityList.refreshEntities).toHaveBeenCalledOnce();
});

it("validates the entity name without requiring it twice", async () => {
  render(<CreateEntityModal onCreated={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "invoices" } });
  expect(screen.getAllByRole("textbox")).toHaveLength(1);
  fireEvent.click(button("Topic"));
  expect(button("Create").disabled).toBe(false);
  fireEvent.click(button("Create"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("create_topic", {
    args: expect.objectContaining({ connectionId: profile.id, name: "invoices" }),
  }));
});

it("shows the production subscription path without asking for it", async () => {
  useAppStore.getState().setDeleteEntityTarget({ type: "subscription", topicName: "billing", name: "processor" });
  render(<DeleteEntityDialog />);
  expect(screen.getByText(/billing\/processor/)).toBeTruthy();
  expect(screen.queryByRole("textbox")).toBeNull();
  fireEvent.click(button("Delete"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("delete_subscription", {
    args: { connectionId: profile.id, topicName: "billing", subscriptionName: "processor" },
  }));
});

it("keeps a newly selected profile intact if an earlier delete finishes in the background", async () => {
  const store = useAppStore.getState();
  const other = { ...profile, id: "two", readOnly: true };
  store.setConnections([profile, other]);
  store.setExplorerQueue("orders");
  store.setDeleteEntityTarget({ type: "queue", name: "orders" });
  let finish!: () => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  const dialog = render(<DeleteEntityDialog />);
  fireEvent.click(button("Delete"));
  fireEvent.click(button("Cancel"));
  dialog.unmount();
  store.setActiveConnectionId(other.id);
  store.setEntities({ queues: ["orders"], topics: {} });
  store.setExplorerQueue("orders");
  await act(async () => { finish(); });
  expect(useAppStore.getState().entities?.queues).toEqual(["orders"]);
  expect(useAppStore.getState().explorerSelection.queueName).toBe("orders");
  expect(useAppStore.getState().eventLog[0].status).toBe("success");
});

it("blocks direct create and delete dialogs on a read-only connection", () => {
  useAppStore.getState().setConnections([{ ...profile, readOnly: true }]);
  const dialog = render(<CreateEntityModal onCreated={vi.fn()} />);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "invoices" } });
  expect(button("Create").disabled).toBe(true);
  dialog.unmount();
  useAppStore.getState().setDeleteEntityTarget({ type: "queue", name: "orders" });
  render(<DeleteEntityDialog />);
  expect(button("Delete").disabled).toBe(true);
  expect(invoke).not.toHaveBeenCalled();
});

it("allows viewing stored session state while blocking set and clear", async () => {
  useAppStore.getState().setConnections([{ ...profile, readOnly: true }]);
  vi.mocked(invoke).mockResolvedValueOnce(sessionState);
  render(<SessionStateModal target={session} onClose={vi.fn()} />);
  expect((await screen.findByDisplayValue<HTMLTextAreaElement>("AP8=")).readOnly).toBe(true);
  expect(button("Clear State").disabled).toBe(true);
  expect(button("Set State").disabled).toBe(true);
  expect(invoke).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith("get_session_state", { args: expect.objectContaining(session) });
});

it("requires separate production confirmation for each session mutation", async () => {
  vi.mocked(invoke).mockResolvedValue(sessionState);
  render(<SessionStateModal target={session} onClose={vi.fn()} />);
  await screen.findByDisplayValue("AP8=");
  fireEvent.click(button("Set State"));
  expect(button("Replace State").disabled).toBe(false);
  fireEvent.click(button("Replace State"));
  await waitFor(() => expect(button("Clear State").disabled).toBe(false));
  fireEvent.click(button("Clear State"));
  const clear = screen.getAllByRole<HTMLButtonElement>("button", { name: "Clear State" })[0];
  expect(clear.disabled).toBe(false);
  fireEvent.click(clear);
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("clear_session_state", { args: expect.objectContaining(session) }));
});

it("clears session state directly when confirmations are off", async () => {
  useAppStore.setState({ confirmOperations: false });
  vi.mocked(invoke).mockResolvedValue(sessionState);
  render(<SessionStateModal target={session} onClose={vi.fn()} />);
  await screen.findByDisplayValue("AP8=");
  fireEvent.click(button("Clear State"));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith("clear_session_state", { args: expect.objectContaining(session) }));
});

it("deletes directly when confirmations are off and still respects read-only profiles", async () => {
  useAppStore.setState({ confirmOperations: false });
  requestEntityDelete({ type: "queue", name: "orders" });
  expect(useAppStore.getState().deleteEntityTarget).toBeNull();
  await waitFor(() => expect(useAppStore.getState().eventLog[0].status).toBe("success"));
  useAppStore.getState().setConnections([{ ...profile, readOnly: true }]);
  requestEntityDelete({ type: "queue", name: "other" });
  expect(invoke).toHaveBeenCalledOnce();
});
