import { useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { useAppStore } from "../../store/appStore";
import { useConnections } from "../../hooks/useConnections";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { Icon } from "../Common/Icon";
import { azureCliEndpoint, extractNamespace, groupConnections } from "../../utils/connection";
import { safeColor } from "../../utils/color";
import { ExportConnectionsModal } from "../Connections/ExportConnectionsModal";
import { ImportConnectionsModal } from "../Connections/ImportConnectionsModal";
import type { Connection } from "../../types";
import { logHandledError } from "../../utils/logging";

type FormMode = { kind: "add" } | { kind: "edit"; connection: Connection };

const ENV_PRESETS: { value: string; color: string }[] = [
  { value: "dev", color: "#22c55e" },
  { value: "staging", color: "#f59e0b" },
  { value: "prod", color: "#ef4444" },
];

type TestResult =
  | { ok: true; queueCount: number; topicCount: number }
  | { ok: false; error: string };

interface ConnectionFormProps {
  initial?: Partial<Connection>;
  onSave: (c: Partial<Connection> & { name: string; connectionString: string }) => Promise<void>;
  onCancel: () => void;
}

function ConnectionForm({ initial, onSave, onCancel }: ConnectionFormProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial?.name ?? "");
  const [authMode, setAuthMode] = useState(initial?.authMode ?? "sas");
  const [readOnly, setReadOnly] = useState(initial?.readOnly ?? false);
  const [sas, setSas] = useState(initial?.authMode === "azureCli" ? "" : initial?.connectionString ?? "");
  const [namespace, setNamespace] = useState(() => {
    const host = extractNamespace(initial?.connectionString ?? "");
    return host !== initial?.connectionString && azureCliEndpoint(host) ? host : "";
  });
  const [environment, setEnvironment] = useState(initial?.environment ?? "");
  const [environmentColor, setEnvironmentColor] = useState(initial?.environmentColor ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const handleEnvironmentChange = (value: string) => {
    setEnvironment(value);
    const preset = ENV_PRESETS.find((p) => p.value === value);
    setEnvironmentColor(preset?.color ?? "");
  };

  const isAzureCli = authMode === "azureCli";
  const connectionString = isAzureCli ? azureCliEndpoint(namespace) : sas.trim();

  const resetFeedback = () => {
    setError("");
    setTestResult(null);
  };

  const handleTest = async () => {
    if (!connectionString) return;
    setTesting(true);
    resetFeedback();
    try {
      const result = await invoke<{ queueCount: number; topicCount: number }>(
        "test_connection",
        { authMode, connectionString }
      );
      setTestResult({ ok: true, queueCount: result.queueCount, topicCount: result.topicCount });
    } catch (err) {
      const msg = String(err);
      logHandledError("Connection test failed", err, { connectionName: name || initial?.name });
      setTestResult({ ok: false, error: msg.length > 200 ? `${msg.slice(0, 200)}…` : msg });
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (testing || saving) return;
    if (isAzureCli && namespace.trim() && !connectionString) {
      setError(t("connectionAuth.invalidNamespace"));
      return;
    }
    if (!name.trim() || !connectionString) {
      setError(t(isAzureCli ? "connectionAuth.required" : "explorer.connectionsModal.required"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave({
        ...initial,
        name: name.trim(),
        authMode,
        readOnly,
        connectionString,
        environment: environment || undefined,
        environmentColor: environmentColor || undefined,
      });
    } catch (err) {
      logHandledError("Failed to save connection", err, { connectionName: name });
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 pt-2">
      <div className="flex flex-col gap-1">
        <label htmlFor="connection-name" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
          {t("explorer.connectionsModal.name")} <span className="text-red-500">*</span>
        </label>
        <input
          id="connection-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Production"
          autoFocus
          className="bm-field"
        />
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="flex flex-col gap-1 flex-[2_1_14rem] min-w-0">
          <label htmlFor="connection-auth" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
            {t("connectionAuth.method")}
          </label>
          <select
            id="connection-auth"
            value={authMode}
            disabled={testing || saving}
            onChange={(e) => {
              setAuthMode(e.target.value === "azureCli" ? "azureCli" : "sas");
              resetFeedback();
            }}
            className="bm-field"
          >
            <option value="sas">{t("connectionAuth.sas")}</option>
            <option value="azureCli">{t("connectionAuth.azureCli")}</option>
          </select>
        </div>
        <div className="flex flex-col gap-1 flex-[1_1_10rem] min-w-0">
          <label htmlFor="connection-environment" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
            {t("explorer.connectionsModal.environment")}
          </label>
          <div className="flex items-center gap-2">
            <select
              id="connection-environment"
              value={environment}
              onChange={(e) => handleEnvironmentChange(e.target.value)}
              className="flex-1 bm-field"
            >
              <option value="">{t("explorer.connectionsModal.envNone")}</option>
              {environment && !ENV_PRESETS.some((p) => p.value === environment) && <option value={environment}>{environment}</option>}
              {ENV_PRESETS.map((p) => (
                <option key={p.value} value={p.value}>
                  {t(`explorer.connectionsModal.env.${p.value}`)}
                </option>
              ))}
            </select>
            {environment && (
              <span
                className="w-4 h-4 rounded-full border border-zinc-300 dark:border-zinc-600 shrink-0"
                style={{ backgroundColor: safeColor(environmentColor) }}
                title={environmentColor}
              />
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="connection-credential" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
          {t(isAzureCli ? "connectionAuth.namespace" : "explorer.connectionsModal.connectionString")} <span className="text-red-500">*</span>
        </label>
        {isAzureCli ? (
          <>
            <input
              id="connection-credential"
              value={namespace}
              disabled={testing || saving}
              onChange={(e) => { setNamespace(e.target.value); resetFeedback(); }}
              placeholder="your-namespace.servicebus.windows.net"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="connection-cli-hint"
              className="selectable bm-field font-mono"
            />
            <p id="connection-cli-hint" className="text-[11px] text-zinc-500 dark:text-zinc-400">{t("connectionAuth.cliHint")}</p>
          </>
        ) : (
          <textarea
            id="connection-credential"
            value={sas}
            disabled={testing || saving}
            onChange={(e) => { setSas(e.target.value); resetFeedback(); }}
            rows={3}
            autoComplete="off"
            spellCheck={false}
            placeholder="Endpoint=sb://your-namespace.servicebus.windows.net/;SharedAccessKeyName=...;SharedAccessKey=..."
            className="selectable bm-field font-mono resize-none"
          />
        )}
      </div>

      <label className="flex items-start gap-2 rounded-md bg-zinc-50 p-3 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
        <input
          type="checkbox"
          checked={readOnly}
          onChange={(e) => setReadOnly(e.target.checked)}
          disabled={saving}
          aria-label={t("connectionAuth.readOnly")}
          aria-describedby="connection-read-only-hint"
          className="mt-0.5 accent-azure-primary"
        />
        <span>{t("connectionAuth.readOnly")}
          <span id="connection-read-only-hint" className="block text-[11px] font-normal text-zinc-500 dark:text-zinc-400">
            {t("connectionAuth.readOnlyHint")}
          </span>
        </span>
      </label>

      {/* Reserved feedback slot keeps the form controls in place after async work. */}
      <div className="h-12 overflow-y-auto" aria-live={error || (testResult && !testResult.ok) ? "assertive" : "polite"}>
        {error ? (
          <p role="alert" className="text-xs text-red-500 dark:text-red-400">{error}</p>
        ) : testResult ? (
          <p
            role={testResult.ok ? "status" : "alert"}
            className={[
              "text-xs px-2.5 py-1.5 rounded",
              testResult.ok
                ? "bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400"
                : "bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400",
            ].join(" ")}
          >
            {testResult.ok
              ? t("explorer.connectionsModal.testSuccess", {
                  queues: testResult.queueCount,
                  topics: testResult.topicCount,
                })
              : t("explorer.connectionsModal.testError", { error: testResult.error })}
          </p>
        ) : null}
      </div>

      <div className="flex justify-between gap-2">
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={testing || saving || !connectionString}
          className="flex min-w-[7.5rem] items-center justify-center gap-1.5 text-xs px-3 py-1.5 rounded border border-zinc-300 dark:border-zinc-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {testing && (
            <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
          )}
          {testing
            ? t("explorer.connectionsModal.testing")
            : t("explorer.connectionsModal.test")}
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="bm-button"
          >
            {t("explorer.connectionsModal.cancel")}
          </button>
          <button
            type="submit"
            disabled={saving || testing}
            className="bm-primary"
          >
            {saving && (
              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
            )}
            {t("explorer.connectionsModal.save")}
          </button>
        </div>
      </div>
    </form>
  );
}

export function ConnectionsPanel() {
  const { t } = useTranslation();
  const { connections, activeConnectionId } = useAppStore();
  const { saveConnection, deleteConnection, setActive, getConnectionForEdit } = useConnections();

  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [loadingEdit, setLoadingEdit] = useState<string | null>(null);
  const [editError, setEditError] = useState("");
  const [transfer, setTransfer] = useState<"import" | "export" | null>(null);
  const [search, setSearch] = useState("");

  const handleSave = async (
    c: Partial<Connection> & { name: string; connectionString: string }
  ) => {
    await saveConnection(c, formMode?.kind === "edit" ? formMode.connection.connectionString : undefined);
    setFormMode(null);
  };

  const handleDelete = async (id: string) => {
    setDeleting(id);
    try {
      await deleteConnection(id);
    } finally {
      setDeleting(null);
    }
  };

  const handleEdit = async (connection: Connection) => {
    setLoadingEdit(connection.id);
    setEditError("");
    try {
      const fullConnection = await getConnectionForEdit(connection.id);
      setFormMode({ kind: "edit", connection: fullConnection });
    } catch (error) {
      logHandledError("Failed to load connection for editing", error, {
        connectionId: connection.id,
      });
      setEditError(String(error));
    } finally {
      setLoadingEdit(null);
    }
  };

  const filtered = search
    ? connections.filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
    : connections;

  const groups = groupConnections(filtered);
  const showGroupHeaders = !search && groups.length > 1;

  const renderConnectionItem = (c: Connection) => (
    <div key={c.id}>
      {formMode?.kind === "edit" && formMode.connection.id === c.id ? (
        <div className="p-3 rounded-lg border border-azure-primary/40 bg-azure-primary/5">
          <p className="text-[10px] font-semibold text-azure-primary mb-2 uppercase tracking-wider">
            {t("explorer.connectionsModal.editing", { name: c.name })}
          </p>
          <ConnectionForm
            initial={formMode.connection}
            onSave={handleSave}
            onCancel={() => setFormMode(null)}
          />
        </div>
      ) : (
        <div
          className={[
            "flex items-center gap-3 px-3 py-2.5 rounded-lg border transition-colors",
            activeConnectionId === c.id
              ? "border-azure-primary/40 bg-azure-primary/5"
              : "border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800",
          ].join(" ")}
        >
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 break-words text-xs font-semibold text-azure-dark dark:text-zinc-200">
                {c.name}
              </span>
              <EnvironmentBadge connection={c} />
              {c.readOnly && (
                <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                  {t("connectionAuth.readOnly")}
                </span>
              )}
              {activeConnectionId === c.id && (
                <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-azure-primary/10 text-azure-primary font-semibold">
                  {t("explorer.connectionsModal.active")}
                </span>
              )}
            </div>
            <p className="bm-muted selectable mt-1 break-words font-mono">
              {c.authMode === "azureCli" ? "Entra ID" : "SAS"} · {extractNamespace(c.connectionString)}
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() => void setActive(c.id)}
              disabled={activeConnectionId === c.id}
              className="bm-grid-action"
            >
              {t("explorer.connectionsModal.use")}
            </button>
            <button
              onClick={() => void handleEdit(c)}
              disabled={loadingEdit === c.id}
              className="p-1 rounded text-zinc-400 hover:text-azure-primary hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
              title={t("explorer.connectionsModal.editTitle")}
            >
              {loadingEdit === c.id ? (
                <span className="block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
              ) : (
                <Icon name="settings" size={13} />
              )}
            </button>
            <button
              onClick={() => void handleDelete(c.id)}
              disabled={deleting === c.id}
              className="p-1 rounded text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"
              title={t("explorer.connectionsModal.deleteTitle")}
            >
              {deleting === c.id ? (
                <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin block" />
              ) : (
                <Icon name="trash" size={13} />
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Search bar */}
      {connections.length > 0 && (
        <div className="px-5 pt-4 pb-0 shrink-0">
          <div className="relative">
            <Icon
              name="search"
              size={12}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("explorer.connectionsModal.searchPlaceholder")}
              aria-label={t("explorer.connectionsModal.searchPlaceholder")}
              className="bm-field w-full px-8"
            />
            {search && (
              <button
                onClick={() => setSearch("")}
                aria-label={t("explorer.properties.close")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300"
              >
                <Icon name="close" size={11} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Connection list */}
      <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-2">
        {editError && <p className="text-xs text-red-500 dark:text-red-400">{editError}</p>}
        {connections.length === 0 && !formMode && (
          <p className="text-xs text-zinc-400 dark:text-zinc-500 py-2">
            {t("explorer.connectionsModal.noConnections")}
          </p>
        )}

        {search && filtered.length === 0 && (
          <p className="text-xs text-zinc-400 dark:text-zinc-500 py-2">
            {t("explorer.connectionsModal.noSearchResults", { query: search })}
          </p>
        )}

        {groups.map(({ key, items }) => (
          <div key={key || "__other"}>
            {showGroupHeaders && (
              <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400 mb-1.5 mt-1 first:mt-0">
                {key
                  ? t(`explorer.connectionsModal.env.${key}`, key)
                  : t("explorer.connectionsModal.groupOther")}
              </p>
            )}
            <div className="space-y-2">
              {items.map(renderConnectionItem)}
            </div>
          </div>
        ))}

        {/* Add form */}
        {formMode?.kind === "add" && (
          <div className="p-3 rounded-lg border border-azure-primary/40 bg-azure-primary/5">
            <p className="text-[10px] font-semibold text-azure-primary mb-2 uppercase tracking-wider">
              {t("explorer.connectionsModal.newConnection")}
            </p>
            <ConnectionForm onSave={handleSave} onCancel={() => setFormMode(null)} />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="bm-dialog-foot justify-between">
        {formMode?.kind !== "add" ? (
          <button
            onClick={() => setFormMode({ kind: "add" })}
            className="bm-primary"
          >
            <span>+</span>
            {t("explorer.connectionsModal.addConnection")}
          </button>
        ) : (
          <div />
        )}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setTransfer("import")}
            className="bm-button"
          >
            {t("connections.importButton")}
          </button>
          <button
            onClick={() => setTransfer("export")}
            disabled={connections.length === 0}
            className="text-xs px-3 py-1.5 rounded border border-zinc-300 dark:border-zinc-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {t("connections.exportButton")}
          </button>
        </div>
      </div>

      {transfer && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) event.preventDefault();
          }}
        >
          {transfer === "import"
            ? <ImportConnectionsModal onClose={() => setTransfer(null)} />
            : <ExportConnectionsModal onClose={() => setTransfer(null)} />}
        </div>
      )}
    </div>
  );
}
