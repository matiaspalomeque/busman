import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useConnections } from "./useConnections";
import { useAppStore } from "../store/appStore";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

const mockInvoke = vi.mocked(invoke);
const mockOpen = vi.mocked(open);
const mockSave = vi.mocked(save);

const CONN_A = {
  id: "a",
  name: "Alpha",
  connectionString: "Endpoint=sb://alpha.servicebus.windows.net/;",
  env: {},
};
const CONN_B = {
  id: "b",
  name: "Beta",
  connectionString: "Endpoint=sb://beta.servicebus.windows.net/;",
  env: {},
};

function makeConfig(
  connections = [CONN_A],
  activeConnectionId: string | null = null,
) {
  return { connections, activeConnectionId };
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState());
  vi.clearAllMocks();
  localStorage.clear();
});

describe("useConnections", () => {
  describe("loadConnections", () => {
    it("fetches connections and syncs the list without auto-selecting", async () => {
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A], "a"));

      const { result } = renderHook(() => useConnections());
      await act(async () => { await result.current.loadConnections(); });

      expect(mockInvoke).toHaveBeenCalledWith("load_connections");
      expect(useAppStore.getState().connections).toHaveLength(1);
      // The persisted activeConnectionId from the backend must NOT be applied on load.
      expect(useAppStore.getState().activeConnectionId).toBeNull();
    });
  });

  describe("getConnectionForEdit", () => {
    it("fetches the full connection only for the explicit edit flow", async () => {
      const editable = {
        ...CONN_A,
        connectionString:
          "Endpoint=sb://alpha.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=secret",
      };
      mockInvoke.mockResolvedValueOnce(editable);

      const { result } = renderHook(() => useConnections());
      let connection!: typeof editable;
      await act(async () => {
        connection = await result.current.getConnectionForEdit("a");
      });

      expect(mockInvoke).toHaveBeenCalledWith("get_connection_for_edit", { id: "a" });
      expect(connection.connectionString).toContain("SharedAccessKey=secret");
      expect(useAppStore.getState().connections).toEqual([]);
    });
  });

  describe("saveConnection", () => {
    it("invokes save_connection and syncs the connections list", async () => {
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A, CONN_B]));

      const { result } = renderHook(() => useConnections());
      await act(async () => {
        await result.current.saveConnection({
          name: "Beta",
          connectionString: "Endpoint=sb://beta.servicebus.windows.net/;",
        });
      });

      expect(mockInvoke).toHaveBeenCalledWith(
        "save_connection",
        expect.objectContaining({
          connection: expect.objectContaining({ name: "Beta" }),
        }),
      );
      expect(useAppStore.getState().connections).toHaveLength(2);
      // Saving a connection must not auto-select it.
      expect(useAppStore.getState().activeConnectionId).toBeNull();
    });

    it("fills in default id and env when they are absent", async () => {
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A]));

      const { result } = renderHook(() => useConnections());
      await act(async () => {
        await result.current.saveConnection({ name: "Alpha", connectionString: "sb://x" });
      });

      expect(mockInvoke).toHaveBeenCalledWith(
        "save_connection",
        expect.objectContaining({
          connection: expect.objectContaining({ id: "", env: {}, authMode: "sas", readOnly: false }),
        }),
      );
    });

    it("preserves private worker settings but removes stale auth overrides when converting to Entra", async () => {
      const profile = { ...CONN_A, authMode: "azureCli" as const, readOnly: true };
      const env = { SERVICE_BUS_CONNECTION_STRING: "old", SERVICE_BUS_NAMESPACE: "wrong", SINGLE_MSG_SCAN_BUDGET: "150" };
      mockInvoke.mockResolvedValueOnce(makeConfig([profile]));
      const { result } = renderHook(() => useConnections());
      await act(async () => { await result.current.saveConnection({ ...profile, env }); });
      expect(mockInvoke).toHaveBeenCalledWith("save_connection", {
        connection: { ...profile, env: { SINGLE_MSG_SCAN_BUDGET: "150" } },
      });
      expect(env.SERVICE_BUS_CONNECTION_STRING).toBe("old");
      expect(useAppStore.getState().connections[0]).toEqual(profile);
    });
  });

  describe("deleteConnection", () => {
    it("keeps a saved profile disconnected when another profile is deleted", async () => {
      useAppStore.getState().setConnections([CONN_A]);
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A], "a"));
      const { result } = renderHook(() => useConnections());
      await act(async () => { await result.current.deleteConnection("b"); });
      expect(useAppStore.getState().activeConnectionId).toBeNull();
    });

    it("invokes delete_connection and removes its localStorage keys", async () => {
      localStorage.setItem("pins:a", "[]");
      localStorage.setItem("dlqThresholds:a", "{}");
      localStorage.setItem("busman.investigations.v1.grid.a", "[]");
      localStorage.setItem("busman.investigations.v1.trace.a", "[]");
      localStorage.setItem("busman.investigations.v1.trace.b", "[]");
      mockInvoke.mockResolvedValueOnce(makeConfig([], null));

      const { result } = renderHook(() => useConnections());
      await act(async () => { await result.current.deleteConnection("a"); });

      expect(mockInvoke).toHaveBeenCalledWith("delete_connection", { id: "a" });
      expect(localStorage.getItem("pins:a")).toBeNull();
      expect(localStorage.getItem("dlqThresholds:a")).toBeNull();
      expect(localStorage.getItem("busman.investigations.v1.grid.a")).toBeNull();
      expect(localStorage.getItem("busman.investigations.v1.trace.a")).toBeNull();
      expect(localStorage.getItem("busman.investigations.v1.trace.b")).toBe("[]");
      expect(useAppStore.getState().connections).toHaveLength(0);
    });
  });

  describe("setActive", () => {
    it("invokes set_active_connection and applies the returned config", async () => {
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A], "a"));

      const { result } = renderHook(() => useConnections());
      await act(async () => { await result.current.setActive("a"); });

      expect(mockInvoke).toHaveBeenCalledWith("set_active_connection", { id: "a" });
      expect(useAppStore.getState().activeConnectionId).toBe("a");
    });

    it("accepts null to deselect the active connection", async () => {
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A], null));

      const { result } = renderHook(() => useConnections());
      await act(async () => { await result.current.setActive(null); });

      expect(useAppStore.getState().activeConnectionId).toBeNull();
    });
  });

  describe("exportConnections", () => {
    it("opens a save dialog and invokes export_connections with the chosen path", async () => {
      mockSave.mockResolvedValueOnce("/tmp/connections.busman");
      mockInvoke.mockResolvedValueOnce(undefined);

      const { result } = renderHook(() => useConnections());
      await act(async () => { await expect(result.current.exportConnections("secret")).resolves.toBe(true); });

      expect(mockSave).toHaveBeenCalled();
      expect(mockInvoke).toHaveBeenCalledWith("export_connections", {
        path: "/tmp/connections.busman",
        password: "secret",
      });
    });

    it("does nothing when the user cancels the save dialog", async () => {
      mockSave.mockResolvedValueOnce(null);

      const { result } = renderHook(() => useConnections());
      await act(async () => { await expect(result.current.exportConnections("secret")).resolves.toBe(false); });

      expect(mockInvoke).not.toHaveBeenCalled();
    });
  });

  describe("importConnections", () => {
    it("distinguishes a cancelled picker from an import with zero new profiles", async () => {
      mockOpen.mockResolvedValueOnce(null);

      const { result } = renderHook(() => useConnections());
      await act(async () => { await expect(result.current.importConnections("pw", false)).resolves.toBeNull(); });
      expect(mockInvoke).not.toHaveBeenCalled();
    });

    it("returns the total connection count when merge=false", async () => {
      mockOpen.mockResolvedValueOnce("/tmp/export.busman");
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A, CONN_B], null));

      const { result } = renderHook(() => useConnections());
      let count: number | null = null;
      await act(async () => { count = await result.current.importConnections("pw", false); });

      expect(count).toBe(2);
      expect(useAppStore.getState().connections).toHaveLength(2);
    });

    it("counts newly merged profiles and preserves the current disconnected state", async () => {
      useAppStore.getState().setConnections([CONN_A]);
      mockOpen.mockResolvedValueOnce("/tmp/export.busman");
      mockInvoke.mockResolvedValueOnce(makeConfig([CONN_A, CONN_B], CONN_A.id));

      const { result } = renderHook(() => useConnections());
      let count: number | null = null;
      await act(async () => { count = await result.current.importConnections("pw", true); });

      expect(count).toBe(1);
      expect(useAppStore.getState().activeConnectionId).toBeNull();
    });
  });
});
