import { useState } from "react";
import { useTranslation } from "react-i18next";
import { entityName, MAX_TARGETS, type ReadProgress, type TraceHit, type TraceReport } from "../../utils/investigation";
import { Icon } from "../Common/Icon";
import { bodyString } from "../../utils/messageBody";
import { muted } from "./InvestigationDialog";

const warning = "break-words text-amber-700 dark:text-amber-300";
const cell = "selectable break-words";

export function ReadStatus({ report, running, stopped, error }: {
  report: ReadProgress | null; running: boolean; stopped: boolean; error: string;
}) {
  const { t } = useTranslation();
  if (!report && !running && !error && !stopped) return null;
  return (
    <div className="min-w-0 space-y-1">
      <div role="status" className="flex min-w-0 flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
        {running && <Icon name="loader" size={14} className="animate-spin text-azure-700 dark:text-azure-400" />}
        {running && (report ? t("investigations.reading", { name: report.current }) : t("investigations.listing"))}
        {stopped && <span className={warning}>{t("investigations.stopped")}</span>}
        {report && <span className="bm-muted tabular-nums">{t("investigations.progress", { count: report.completed, total: report.total })}</span>}
      </div>
      {error && <p role="alert" className="selectable break-all text-red-600 dark:text-red-400">{error}</p>}
      {report && report.total > MAX_TARGETS && <p className={warning}>{t("investigations.limit", { limit: MAX_TARGETS })}</p>}
      {report && report.total === 0 && <p>{t("investigations.noEntities")}</p>}
      {report && report.errors.length > 0 &&
        <details className={warning}>
          <summary tabIndex={0} className="cursor-pointer">{t("investigations.errors", { count: report.errors.length })}</summary>
          <ul className="selectable max-h-28 list-disc overflow-auto pl-4">
            {report.errors.map((message, index) => <li key={index}>{message}</li>)}
          </ul>
        </details>}
    </div>
  );
}

export function TraceSummary({ report }: { report: TraceReport }) {
  const { t } = useTranslation();
  const limited = report.sources.filter((item) => item.limited).length;
  return <>
    <p className="text-sm font-semibold tabular-nums">{t("investigations.found", { count: report.matches.length, scanned: report.scanned })}</p>
    {report.sources.length > 0 && <details>
      <summary tabIndex={0} className={"cursor-pointer " + (limited ? warning : muted)}>
        {limited ? t("investigations.truncated", { count: limited }) : t("investigations.coverage")}
      </summary>
      <ul className="selectable max-h-24 overflow-auto break-all py-1">
        {report.sources.map(({ target, source, scanned, limited }, i) =>
          <li key={i} className={limited ? warning : ""}>
            {t("explorer.entityManagement." + target.kind)} · {entityName(target)} · {t("modeSelector." + source)} · {scanned}
            {limited && " · " + t("investigations.limited")}
          </li>)}
      </ul>
    </details>}
    {report.budgetReached && <p className={warning}>{t("investigations.budget")}</p>}
  </>;
}

function MessageComparison({ first, second }: { first: TraceHit; second?: TraceHit }) {
  const { t } = useTranslation();
  const columns = second ? [first, second] : [first];
  const bodyEqual = second && (first.message.bodyEncoding ?? "utf8") === (second.message.bodyEncoding ?? "utf8")
    && bodyString(first.message.body) === bodyString(second.message.body);
  const fields = [
    ["explorer.properties.source", (hit: TraceHit) => [
      t("explorer.entityManagement." + hit.target.kind), entityName(hit.target), t("modeSelector." + hit.source),
    ].join(" · ")],
    ["explorer.properties.messageId", (hit: TraceHit) => hit.message.messageId],
    ["explorer.properties.subject", (hit: TraceHit) => hit.message.subject],
    ["explorer.properties.sequenceNumber", (hit: TraceHit) => hit.message.sequenceNumber],
    ["investigations.deliveryCount", (hit: TraceHit) => hit.message.deliveryCount],
    ["explorer.properties.deadLetterReason", (hit: TraceHit) => hit.message.deadLetterReason],
    ["explorer.properties.deadLetterDescription", (hit: TraceHit) => hit.message.deadLetterErrorDescription],
    ["explorer.properties.applicationProperties", (hit: TraceHit) => hit.message.applicationProperties
      ? JSON.stringify(Object.fromEntries(Object.entries(hit.message.applicationProperties).sort(([a], [b]) => a.localeCompare(b))), null, 2)
      : null],
  ] as const;

  return (
    <div className="space-y-2">
      <div className="bm-table-frame">
        <table className="bm-table">
          <thead><tr>
            <th className={cell + " w-40"}>{t("explorer.properties.properties")}</th>
            {columns.map((_, i) => <th key={i} className={cell}>{i === 0 ? "A" : "B"}</th>)}
          </tr></thead>
          <tbody>
            {fields.map(([key, get]) => {
              const values = columns.map((hit) => get(hit));
              if (values.every((value) => value == null)) return null;
              const changed = second && values[0] !== values[1];
              return <tr key={key} className={changed ? "bg-amber-50 dark:bg-amber-900/20" : ""}>
                <th scope="row" className={cell + " text-left font-normal"}>{t(key)}</th>
                {values.map((value, i) => <td className={cell + " whitespace-pre-wrap font-mono"} key={i}>{value ?? "—"}</td>)}
              </tr>;
            })}
          </tbody>
        </table>
      </div>
      <p className="font-medium">{second ? t(bodyEqual ? "investigations.same" : "investigations.different") : t("explorer.properties.body")}</p>
      <div className="flex gap-2">
        {columns.map(({ message }, i) => (
          <label key={i} className="min-w-0 flex-1">
            {i === 0 ? "A" : "B"} · {message.bodyEncoding === "base64" ? "Base64" : "UTF-8"}
            <textarea readOnly spellCheck={false} value={bodyString(message.body)} placeholder={t("explorer.properties.bodyEmpty")}
              className="bm-field selectable mt-1 h-40 w-full resize-y bg-zinc-50 p-3 font-mono text-[11px] leading-5 dark:bg-zinc-950" />
          </label>
        ))}
      </div>
    </div>
  );
}

export function TraceTimeline({ matches }: { matches: TraceHit[] }) {
  const { t } = useTranslation();
  const [a, setA] = useState(0);
  const [b, setB] = useState(matches.length > 1 ? 1 : -1);
  return (
    <div className="space-y-3">
      <p className={muted}>{t("investigations.chronology")}</p>
      <ol className="max-h-40 divide-y divide-zinc-200 overflow-auto rounded border border-zinc-200 dark:divide-zinc-700 dark:border-zinc-700">
        {matches.map(({ message, target, source }, i) => (
          <li key={i} className={"flex items-center gap-2 px-2 py-1.5 " + (a === i || b === i ? "bg-azure-50/60 dark:bg-azure-900/20" : "")}>
            {(["A", "B"] as const).map((label) =>
              <button type="button" key={label} aria-label={t("investigations.choose", { label, index: i + 1 })}
                aria-pressed={(label === "A" ? a : b) === i}
                disabled={label === "B" && i === a}
                onClick={() => {
                  if (label === "B") setB(b === i ? -1 : i);
                  else { if (b === i) setB(a); setA(i); }
                }}
                className="rounded border border-zinc-300 px-2 py-1 font-medium hover:border-azure-600 aria-pressed:border-azure-700 aria-pressed:bg-azure-700 aria-pressed:text-white disabled:opacity-40 dark:border-zinc-600">
                {label}
              </button>)}
            <span className="w-8 text-right tabular-nums">{i + 1}</span>
            <time className="selectable w-56 shrink-0 break-all font-mono text-[11px]">{message.enqueuedTimeUtc ?? "—"}</time>
            <span className="w-14">{t("modeSelector." + source)}</span>
            <span className="selectable min-w-0 flex-1 break-all">{entityName(target)}</span>
            <span className="selectable min-w-0 flex-1 break-all font-mono">{message.messageId}</span>
          </li>
        ))}
      </ol>
      <MessageComparison first={matches[a]} second={matches[b]} />
    </div>
  );
}
