import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import "../../i18n";
import { useAppStore } from "../../store/appStore";
import { ConnectionsPanel } from "./ConnectionsPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const listed = { id: "demo", name: "Demo", environment: "qa", connectionString: "Endpoint=sb://example.invalid/", env: {} };
const full = { ...listed, connectionString: listed.connectionString + ";SharedAccessKey=fixture", env: { MAX_WAIT_TIME_IN_MS: "5000" } };

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState());
  useAppStore.getState().setConnections([listed]);
  useAppStore.getState().setActiveConnectionId(listed.id);
  useAppStore.getState().setExplorerQueue("orders");
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke)
    .mockResolvedValueOnce({ ...full, connectionString: ` ${full.connectionString} ` })
    .mockResolvedValueOnce({ connections: [listed], activeConnectionId: listed.id });
});

it.each([false, true])("preserves private profile settings and clears the active selection only on a key change (rotate = %s)", async (rotate) => {
  render(<ConnectionsPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const credential = await screen.findByDisplayValue(full.connectionString);
  const connectionString = rotate ? full.connectionString + "2" : full.connectionString;
  if (rotate) fireEvent.change(credential, { target: { value: connectionString } });
  fireEvent.change(screen.getByDisplayValue("Demo"), { target: { value: "Renamed" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByDisplayValue("Renamed")).toBeNull());
  expect(invoke).toHaveBeenCalledWith("save_connection", {
    connection: expect.objectContaining({ ...full, name: "Renamed", connectionString }),
  });
  expect(useAppStore.getState().explorerSelection.kind).toBe(rotate ? "none" : "queue");
});

it("tests and saves an Entra namespace without forwarding the old SAS secret", async () => {
  const connectionString = "Endpoint=sb://orders.servicebus.windows.net/;";
  const saved = { ...listed, connectionString, authMode: "azureCli", readOnly: true };
  vi.mocked(invoke).mockReset()
    .mockResolvedValueOnce(full)
    .mockResolvedValueOnce({ queueCount: 2, topicCount: 1 })
    .mockResolvedValueOnce({ connections: [saved], activeConnectionId: listed.id });
  render(<ConnectionsPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(await screen.findByLabelText("Authentication"), { target: { value: "azureCli" } });
  expect(screen.queryByDisplayValue(full.connectionString)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Service Bus namespace/), { target: { value: " Orders " } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Read-only" }));
  fireEvent.click(screen.getByRole("button", { name: "Test" }));
  expect((await screen.findByRole("status")).textContent).toContain("2 queues");
  expect(invoke).toHaveBeenCalledWith("test_connection", { connectionString, authMode: "azureCli" });

  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText(/Entra ID · orders.servicebus.windows.net/)).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("save_connection", {
    connection: expect.objectContaining({ ...saved, env: full.env }),
  });
  expect(useAppStore.getState().connections[0]).toEqual(saved);
  expect(useAppStore.getState().explorerSelection.kind).toBe("none");
});

it("loads an Entra profile for editing and rejects credentials or alternate hosts in its namespace", async () => {
  vi.mocked(invoke).mockReset().mockResolvedValueOnce({
    ...listed, connectionString: "Endpoint=sb://orders.servicebus.windows.net/;", authMode: "azureCli", readOnly: true,
  });
  render(<ConnectionsPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const namespace = await screen.findByDisplayValue("orders.servicebus.windows.net");
  expect((screen.getByRole("checkbox", { name: "Read-only" }) as HTMLInputElement).checked).toBe(true);
  for (const value of ["orders.servicebus.windows.net.invalid", full.connectionString]) {
    fireEvent.change(namespace, { target: { value } });
    expect((screen.getByRole("button", { name: "Test" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert").textContent).toContain("namespace");
  }
  expect(invoke).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByLabelText("Authentication"), { target: { value: "sas" } });
  expect((screen.getByLabelText(/Connection String/) as HTMLTextAreaElement).value).toBe("");
});
