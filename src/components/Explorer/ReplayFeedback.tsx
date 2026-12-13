import { useTranslation } from "react-i18next";
import type { EventLogEntry } from "../../types";

export function ReplayFeedback({ entry }: { entry: EventLogEntry }) {
  const { t } = useTranslation();
  if (entry.operation === "Recovery" && entry.scope?.replaySource) {
    const observations = entry.replayReturns ?? [];
    return (
      <div role="status" className="space-y-1 p-3 text-xs text-zinc-600 dark:text-zinc-300">
        <p className={observations.length ? "text-amber-700 dark:text-amber-300" : ""}>
          {t("recovery.observed", { count: observations.length })}
        </p>
        {observations.length > 0 && <details>
          <summary className="cursor-pointer">{t("recovery.returnDetails")}</summary>
          <div className="max-h-32 overflow-auto break-words font-mono">{observations.map((item) => (
            <p key={item.sequenceNumber}>{t("explorer.replayFeedback.observed", { time: new Date(item.observedAt).toLocaleString(), sequence: item.sequenceNumber })}</p>
          ))}</div>
        </details>}
        <p>{t("recovery.observationHelp")}</p>
      </div>
    );
  }
  if (entry.status !== "success" || !entry.scope?.replaySource) return null;
  const returned = entry.replayReturn;
  return (
    <div role="status" className={`p-3 text-xs break-words ${returned ? "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200" : "bg-zinc-50 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"}`}>
      <p className="font-medium">{t(returned ? "explorer.replayFeedback.returned" : "explorer.replayFeedback.sent")}</p>
      <p className="mt-1">{returned
        ? t("explorer.replayFeedback.observed", { time: new Date(returned.observedAt).toLocaleString(), sequence: returned.sequenceNumber })
        : t("explorer.replayFeedback.checkOnBrowse")}</p>
    </div>
  );
}
