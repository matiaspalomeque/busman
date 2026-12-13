import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Connection } from "../../types";
import { Icon } from "../Common/Icon";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { useInvestigation } from "../../hooks/useInvestigation";
import { MAX_LOADED_BYTES, MAX_LOADED_MESSAGES } from "../../store/messageSlice";
import {
  MAX_MATCHES, MAX_PER_SOURCE, MAX_TARGETS, traceMessages, traceQuerySchema, type TraceQuery, type TraceReport,
} from "../../utils/investigation";
import { compareProfiles, MAX_DIFFERENCES, type ComparisonReport } from "../../utils/environmentComparison";
import { action, input, InvestigationDialog, primary, SavedSearches } from "./InvestigationDialog";
import { ComparisonResults } from "./ComparisonResults";
import { ReadStatus, TraceSummary, TraceTimeline } from "./InvestigationResults";

function NameFilter({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return <label className="bm-label flex-1">
    {t("investigations.entityFilter")}
    <input className={input} value={value} placeholder={t("investigations.allEntities")}
      onChange={(event) => onChange(event.target.value)} />
  </label>;
}

export function InvestigationModal({ onClose, initialCorrelationId = "" }: {
  onClose: () => void; initialCorrelationId?: string;
}) {
  const { t } = useTranslation();
  const run = useInvestigation<TraceReport>(onClose);
  const connection = run.connections.find((profile) => profile.id === run.activeId);
  const [query, setQuery] = useState<TraceQuery>({ correlationId: initialCorrelationId, mode: "both", count: 50, filter: "" });
  const change = (patch: Partial<TraceQuery>) => {
    run.reset();
    setQuery({ ...query, ...patch });
  };
  const valid = traceQuerySchema.safeParse(query).success;
  const { running, report } = run;
  if (run.stale || !connection) return null;
  return (
    <InvestigationDialog icon="search" title={t("investigations.traceTitle")} onClose={onClose}
      scope={t("investigations.traceScope", { limit: MAX_TARGETS, messages: MAX_LOADED_MESSAGES,
        matches: MAX_MATCHES, bytes: MAX_LOADED_BYTES / 1024 / 1024 })}>
      <div className="flex items-center gap-2">
        <EnvironmentBadge connection={connection} />
        <span className="selectable min-w-0 break-words font-medium">{connection.name}</span>
      </div>
      <fieldset disabled={running}>
        <SavedSearches connectionId={connection.id} kind="trace" schema={traceQuerySchema}
          draft={valid ? query : null} onLoad={change} />
      </fieldset>
      <form className="flex items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        if (running) run.stop();
        else if (valid) void run.start(traceMessages(connection.id, query));
      }}>
        <fieldset className="grid min-w-0 flex-1 grid-cols-[1.25fr_1fr_auto_8.5rem] items-end gap-3" disabled={running}>
          <label className="bm-label flex-1">
            {t("explorer.properties.correlationId")}
            <input data-dialog-initial-focus required value={query.correlationId} className={input}
              onChange={(event) => change({ correlationId: event.target.value })} />
          </label>
          <NameFilter value={query.filter} onChange={(filter) => change({ filter })} />
          <label className="bm-label">
            {t("explorer.properties.source")}
            <select className={input} value={query.mode}
              onChange={(event) => change({ mode: event.target.value as TraceQuery["mode"] })}>
              {(["normal", "dlq", "both"] as const).map((mode) =>
                <option key={mode} value={mode}>{t("modeSelector." + mode)}</option>)}
            </select>
          </label>
          <label className="bm-label">
            {t("investigations.perSource")}
            <input className={input} type="number" min={1} max={MAX_PER_SOURCE} required value={query.count || ""}
              onChange={(event) => change({ count: Number(event.target.value) })} />
          </label>
        </fieldset>
        <button className={running ? action : primary} type="submit" disabled={!running && !valid}>
          <Icon name={running ? "loader" : "search"} size={14} className={running ? "animate-spin" : undefined} />
          {t(running ? "explorer.toolbar.stop" : "investigations.search")}
        </button>
      </form>
      <ReadStatus {...run} />
      {report && report.total > 0 && <>
        <TraceSummary report={report} />
        {!running && report.matches.length > 0 && <TraceTimeline matches={report.matches} />}
      </>}
    </InvestigationDialog>
  );
}

function ProfileSelect({ label, profiles, value, onSelect, initial }: {
  label: string; profiles: Connection[]; value?: Connection; onSelect: (id: string) => void; initial?: boolean;
}) {
  const id = useId();
  return (
    <div className="bm-label">
      <label htmlFor={id}>{label}</label>
      <div className="bm-field relative h-full gap-2 py-[5px] focus-within:border-azure-600 focus-within:ring-2 focus-within:ring-azure-600/20">
        {/* A native select keeps keyboard and platform menus. Its visible label can wrap. */}
        <select id={id} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:opacity-0"
          value={value?.id ?? ""} data-dialog-initial-focus={initial ? "" : undefined}
          onChange={event => onSelect(event.target.value)}>
          {!value && <option value="" disabled>—</option>}
          {profiles.map(profile => <option key={profile.id} value={profile.id}>
            {profile.name}{profile.environment ? " · " + profile.environment : ""}
          </option>)}
        </select>
        <span aria-hidden="true" className="flex w-full min-w-0 items-center gap-2">
          {value && <EnvironmentBadge connection={value} />}
          <span className="min-w-0 flex-1 text-balance text-[13px] [overflow-wrap:anywhere]">{value?.name ?? "—"}</span>
          <Icon name="chevronDown" size={14} className="shrink-0 text-zinc-500 dark:text-zinc-400" />
        </span>
      </div>
    </div>
  );
}

export function CompareModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const run = useInvestigation<ComparisonReport>(onClose);
  const { connections, running, report } = run;
  const [leftId, setLeft] = useState<string | undefined>(run.activeId ?? connections[0]?.id);
  const [rightId, setRight] = useState(connections.find((profile) => profile.id !== leftId)?.id);
  const [filter, setFilter] = useState("");
  const left = connections.find((profile) => profile.id === leftId);
  const right = connections.find((profile) => profile.id === rightId);
  const swap = () => {
    run.reset();
    setLeft(rightId);
    setRight(leftId);
  };
  if (run.stale) return null;
  return (
    <InvestigationDialog title={t("investigations.compareTitle")} onClose={onClose} icon="compare"
      scope={t("investigations.compareScope", { limit: MAX_TARGETS, differences: MAX_DIFFERENCES })}>
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        if (running) run.stop();
        else if (left && right && left !== right) void run.start(compareProfiles(left, right, filter));
      }}>
        <fieldset className="grid min-w-0 grid-cols-[1fr_auto_1fr] gap-3 disabled:opacity-70" disabled={running}>
          <ProfileSelect label={t("investigations.left")} profiles={connections} value={left} initial
            onSelect={id => { run.reset(); if (rightId === id) setRight(leftId); setLeft(id); }} />
          <button type="button" className="bm-icon-button mt-[22px] self-center" disabled={!left || !right}
            title={t("investigations.swap")} aria-label={t("investigations.swap")} onClick={swap}>
            <Icon name="swap" size={16} />
          </button>
          <ProfileSelect label={t("investigations.right")} profiles={connections} value={right}
            onSelect={id => { run.reset(); if (leftId === id) setLeft(rightId); setRight(id); }} />
        </fieldset>
        <div className="flex items-center gap-3">
          <div className="relative min-w-0 flex-1">
            <Icon name="search" size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400" />
            <input type="search" disabled={running} className="bm-field w-full pl-8" value={filter}
              aria-label={t("investigations.entityFilter")} placeholder={t("investigations.filterHint")}
              onChange={event => { run.reset(); setFilter(event.target.value); }} />
          </div>
          <button type="submit" className={running ? action : primary} disabled={!left || !right || left === right}>
            <Icon name={running ? "loader" : "compare"} size={15} className={running ? "animate-spin" : undefined} />
            {t(running ? "explorer.toolbar.stop" : "investigations.compare")}
          </button>
        </div>
      </form>
      {report && left && right && !running && report.total > 0
        ? <ComparisonResults report={report} left={left} right={right} stopped={run.stopped} error={run.error} />
        : <ReadStatus {...run} />}
    </InvestigationDialog>
  );
}
