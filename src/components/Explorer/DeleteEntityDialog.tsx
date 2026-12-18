import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { useAppStore, selectActiveConnection, type AppState } from "../../store/appStore";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { Icon } from "../Common/Icon";
import { extractNamespace } from "../../utils/connection";
import { WriteWarning } from "./WriteWarning";

type Target = NonNullable<AppState["deleteEntityTarget"]>;

export function requestEntityDelete(target: Target) {
  const state = useAppStore.getState();
  if (state.confirmOperations) return state.setDeleteEntityTarget(target);
  void deleteEntity(target).catch(error => state.setLastBrowseError(String(error)));
}

async function deleteEntity({ type, name, topicName }: Target) {
  const state = useAppStore.getState();
  const conn = selectActiveConnection(state);
  if (!conn || conn.readOnly) return;
  const { clearExplorerSelection, clearPeekResults, addEventLogEntry, updateEventLogEntry, removeEntity } = state;
  const namespace = extractNamespace(conn.connectionString);
  const displayName = type === "subscription" ? `${topicName}/${name}` : name;

  const isSelectedEntity = () => {
    const { explorerSelection } = useAppStore.getState();
    if (type === "queue") {
      return explorerSelection.kind === "queue" && explorerSelection.queueName === name;
    }
    if (type === "subscription") {
      return (
        explorerSelection.kind === "subscription" &&
        explorerSelection.topicName === topicName &&
        explorerSelection.subscriptionName === name
      );
    }
    // For topics, check if any subscription of this topic is selected
    if (type === "topic") {
      return explorerSelection.kind === "subscription" && explorerSelection.topicName === name;
    }
    return false;
  };

  const logId = crypto.randomUUID();
  addEventLogEntry({
    id: logId,
    time: new Date().toISOString(),
    namespace,
    entity: displayName,
    entityType: type === "queue" ? "Queue" : type === "topic" ? "Topic" : "Subscription",
    operation: "Delete",
    status: "running",
  });

  try {
    if (type === "queue") {
      await invoke("delete_queue", { args: { connectionId: conn.id, name } });
    } else if (type === "topic") {
      await invoke("delete_topic", { args: { connectionId: conn.id, name } });
    } else {
      if (!topicName) {
        throw new Error("Missing topic name");
      }
      await invoke("delete_subscription", {
        args: { connectionId: conn.id, topicName, subscriptionName: name },
      });
    }

    updateEventLogEntry(logId, "success");

    // A dismissed dialog can finish after another namespace has loaded.
    const current = useAppStore.getState();
    const active = selectActiveConnection(current);
    if (active?.id !== conn.id || active.connectionString !== conn.connectionString || active.authMode !== conn.authMode) return;

    // Clear selection if the deleted entity was selected
    if (isSelectedEntity()) {
      clearExplorerSelection();
      clearPeekResults();
    }

    removeEntity(type, name, topicName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateEventLogEntry(logId, "error", message);
    throw error;
  }
}

export function DeleteEntityDialog() {
  const { t } = useTranslation();
  const conn = useAppStore(selectActiveConnection);
  const { deleteEntityTarget, setDeleteEntityTarget } = useAppStore();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setDeleteEntityTarget(null);
    setError(null);
  };

  const dialog = useRef<HTMLDivElement>(null);
  useDialogFocus(dialog, close);

  if (!deleteEntityTarget) return null;

  const { type, name, topicName } = deleteEntityTarget;
  const typeLabel = t(`explorer.entityManagement.${type}`);
  const displayName = type === "subscription" ? `${topicName}/${name}` : name;

  const handleDelete = async () => {
    if (!conn || conn.readOnly || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteEntity(deleteEntityTarget);
      if (useAppStore.getState().deleteEntityTarget === deleteEntityTarget) close();
    } catch (error) {
      setError(t("explorer.entityManagement.deleteError", { type: typeLabel, error: String(error) }));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="bm-overlay"
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="delete-entity-title" className="bm-dialog min-h-[17rem] max-w-md">
        {/* Header */}
        <div className="bm-dialog-head">
          <h2 id="delete-entity-title" className="text-sm font-semibold text-red-600 dark:text-red-400 flex items-center gap-2">
            <Icon name="trash" size={15} />
            {t("explorer.entityManagement.delete")} {typeLabel}
          </h2>
          <button onClick={close} aria-label={t("explorer.properties.close")} className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200">
            <Icon name="close" size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto break-words px-4 py-4 space-y-3">
          <p className="text-xs text-zinc-600 dark:text-zinc-300">
            {t("explorer.entityManagement.deleteConfirm", { type: typeLabel, name: displayName })}
          </p>

          {type === "topic" && (
            <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-3 py-2 rounded">
              {t("explorer.entityManagement.deleteTopicWarning")}
            </p>
          )}

          <WriteWarning connection={conn} />

          <div className="h-12 overflow-y-auto" aria-live="assertive">
            {error && (
              <div role="alert" className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 px-3 py-2 rounded">
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="bm-dialog-foot">
          <button
            data-dialog-initial-focus
            onClick={close}
            className="px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-600 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"
          >
            {t("explorer.entityManagement.cancel")}
          </button>
          <button
            onClick={handleDelete}
            disabled={deleting || !conn || conn.readOnly}
            className="px-4 py-1.5 text-xs rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
          >
            {deleting ? t("explorer.entityManagement.deleting") : t("explorer.entityManagement.delete")}
          </button>
        </div>
      </div>
    </div>
  );
}
