import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ExplorerSelection, PeekedMessage } from "../../types";
import { isDeadLetterMessage } from "../../utils/messageOperation";
import { getDisplayEntity } from "./toolbarActions";

export function useScanBudget(connectionId?: string) {
  const [result, setResult] = useState<{ id: string; limit: number | null }>();
  useEffect(() => {
    if (!connectionId) { setResult(undefined); return; }
    let active = true;
    void invoke<number>("recovery_scan_budget", { connectionId }).then(limit => {
      if (active) setResult({ id: connectionId, limit: Number.isInteger(limit) && limit >= 50 && limit <= 500 ? limit : null });
    }).catch(() => {
      if (active) setResult({ id: connectionId, limit: null });
    });
    return () => { active = false; };
  }, [connectionId]);
  return connectionId && result?.id === connectionId ? result.limit : undefined;
}

interface Props {
  limit: number | null | undefined;
  selection: ExplorerSelection;
  message: PeekedMessage;
  action: "replay" | "delete" | "move";
  destination?: string;
}

export function SingleActionDetails({ limit, selection, message, action, destination }: Props) {
  const { t } = useTranslation();
  const source = `${getDisplayEntity(selection)}${isDeadLetterMessage(message) ? " / DLQ" : ""} #${message.sequenceNumber}`;
  const topic = selection.kind === "subscription" && action === "replay";
  const target = destination ?? (topic ? `Topic · ${selection.topicName}` : selection.queueName);
  return <div className="space-y-1 break-words text-xs">
    <strong>{action === "delete" ? source : t("safety.route", { source, destination: target || "…" })}</strong>
    {action === "replay" && <p>{t("safety.remove")}</p>}
    {topic && <p className="text-amber-600 dark:text-amber-400">{t("safety.fanout")}</p>}
    <p role={limit === null ? "alert" : "status"}>
      {limit == null ? t(limit === null ? "safety.budgetError" : "safety.budgetLoading")
        : t(message.state?.toLowerCase() === "deferred" ? "safety.deferred" : "safety.scan", { limit })}
    </p>
  </div>;
}
