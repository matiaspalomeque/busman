import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Connection } from "../../types";
import type { ComparisonReport } from "../../utils/environmentComparison";
import { entityKey, entityName, MAX_TARGETS } from "../../utils/investigation";
import { Icon } from "../Common/Icon";
import { EnvironmentBadge, environmentLabel } from "./EnvironmentBadge";
import { ReadStatus } from "./InvestigationResults";

type Difference = ComparisonReport["differences"][number];
type Section = "all" | "left" | "right" | "settings";

function Presence({ present }: { present: boolean }) {
  const { t } = useTranslation();
  return (
    <span className={"inline-flex items-center gap-1.5 font-medium " + (present
      ? "text-emerald-700 dark:text-emerald-300"
      : "text-zinc-500 dark:text-zinc-400")}>
      <Icon name={present ? "present" : "missing"} size={14} />
      {t(present ? "investigations.present" : "investigations.absent")}
    </span>
  );
}

function SettingValue({ row, value }: { row: Difference; value: string | null }) {
  const { t } = useTranslation();
  if (row.field === "presence") return <Presence present={value !== null} />;
  if (row.field === "rule" && value === null) return <Presence present={false} />;
  if (value === null) return <span className="bm-muted italic">{t("investigations.unset")}</span>;
  return (
    <code className="block w-fit max-w-full whitespace-pre-wrap rounded bg-amber-50 px-1.5 py-0.5 text-[11px] leading-4 text-amber-950 dark:bg-amber-400/10 dark:text-amber-200">
      {value || '""'}
    </code>
  );
}

function DifferenceTable({ rows, left, right }: {
  rows: Difference[]; left: string; right: string;
}) {
  const { t } = useTranslation();
  const showField = rows.some(row => row.field !== "presence");
  const byEntity = new Map<string, Difference[]>();
  for (const row of rows) {
    const key = entityKey(row.entity);
    const fields = byEntity.get(key);
    if (fields) fields.push(row);
    else byEntity.set(key, [row]);
  }
  return (
    <div className="bm-table-frame">
      <table className="bm-table selectable">
        <thead>
          <tr>
            <th scope="col" className={showField ? "w-[26%]" : "w-1/2"}>{t("investigations.entity")}</th>
            {showField && <th scope="col" className="w-[24%]">{t("investigations.field")}</th>}
            <th scope="col">{left}</th>
            <th scope="col">{right}</th>
          </tr>
        </thead>
        {Array.from(byEntity, ([key, fields]) => (
          <tbody key={key}>
            {fields.map((row, index) => (
              <tr key={index}>
                {!index && <th scope="rowgroup" rowSpan={fields.length}>
                  <div className="flex items-start gap-2">
                    <Icon name={row.entity.kind} size={15} className="mt-px shrink-0 text-azure-700 dark:text-azure-400" />
                    <span className="min-w-0">
                      <span className="text-[13px]">{entityName(row.entity)}</span>{" "}
                      <span className={showField ? "bm-muted block" : "bm-muted ml-1"}>{t("explorer.entityManagement." + row.entity.kind)}</span>
                    </span>
                  </div>
                </th>}
                {showField && <td className="text-zinc-600 dark:text-zinc-300">
                  {row.field === "rule" ? t("investigations.rule", { name: row.name })
                    : row.field === "presence" ? t("investigations.presence") : t("explorer.entityDetails." + row.field)}
                </td>}
                <td><SettingValue row={row} value={row.left} /></td>
                <td><SettingValue row={row} value={row.right} /></td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export function ComparisonResults({ report, left, right, stopped, error }: {
  report: ComparisonReport; left: Connection; right: Connection; stopped: boolean; error: string;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section>("all");
  const leftEnv = environmentLabel(left);
  const rightEnv = environmentLabel(right);
  // Two profiles can share an environment or have no environment assigned.
  const distinct = leftEnv && rightEnv && leftEnv !== rightEnv;
  const a = distinct ? leftEnv : t("investigations.left");
  const b = distinct ? rightEnv : t("investigations.right");
  const { differences, total, completed, errors, limitReached } = report;
  const partial = stopped || !!error || errors.length > 0 || limitReached || total > MAX_TARGETS || completed < total;
  const groups: Record<Section, Difference[]> = { all: [], left: [], right: [], settings: [] };
  for (const row of differences) {
    if (row.field !== "presence") groups.settings.push(row);
    else if (row.left !== null) groups.left.push(row);
    else groups.right.push(row);
  }
  groups.all = [...groups.left, ...groups.right, ...groups.settings];
  const tabs: [Section, string][] = [
    ["all", t("investigations.allDifferences")],
    ["left", t("investigations.onlyIn", { profile: a })],
    ["right", t("investigations.onlyIn", { profile: b })],
    ["settings", t("investigations.settings")],
  ];
  const count = differences.length;
  const exclusive = count > 0 && !partial
    ? groups.left.length === count ? left : groups.right.length === count ? right : null
    : null;
  const queuesOnly = differences.every(row => row.entity.kind === "queue");
  const identical = !partial && !count;
  const summary = count ? t("investigations.differences", { count })
    : t(partial ? "investigations.incomplete" : "investigations.identical");
  const filters = tabs.filter(([key]) => groups[key].length > 0);
  return (
    <section className="space-y-3 border-t border-zinc-200 pt-4 dark:border-zinc-700">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 aria-live="polite" className="flex min-w-0 flex-wrap items-center gap-2 text-base font-semibold tracking-tight [overflow-wrap:anywhere]">
          {identical && <Icon name="present" size={17} className="text-emerald-600 dark:text-emerald-400" />}
          {exclusive ? <>
            {t(queuesOnly ? "investigations.onlyQueues" : "investigations.onlyEntities", { count })}{" "}
            {distinct ? <EnvironmentBadge connection={exclusive} /> : exclusive === left ? a : b}
          </> : summary}
        </h3>
        <ReadStatus report={report} running={false} stopped={stopped} error={error} />
      </div>
      {limitReached && <p role="status" className="text-amber-700 dark:text-amber-300">{t("investigations.budget")}</p>}
      {filters.length > 2 &&
        <div role="group" aria-label={t("investigations.filterDifferences")} className="flex flex-wrap gap-1">
          {filters.map(([key, label]) => (
            <button type="button" key={key} aria-pressed={section === key} onClick={() => setSection(key)}
              className="flex min-h-7 min-w-0 items-center gap-2 rounded-md px-2.5 font-medium text-zinc-600 [overflow-wrap:anywhere] hover:bg-zinc-100 aria-pressed:bg-azure-50 aria-pressed:text-azure-800 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:aria-pressed:bg-azure-900/50 dark:aria-pressed:text-azure-200">
              {label}{" "}<span className="text-[11px] tabular-nums">{groups[key].length}</span>
            </button>
          ))}
        </div>}
      {count > 0 && <DifferenceTable rows={groups[section]} left={a} right={b} />}
    </section>
  );
}
