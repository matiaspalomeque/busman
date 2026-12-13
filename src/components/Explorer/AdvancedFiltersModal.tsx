import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Icon } from "../Common/Icon";
import { useAppStore } from "../../store/appStore";
import {
  MAX_CONDITIONS, emptyFilters, fields, messageFiltersSchema, operators, validCondition,
  type AdvancedFilter, type Condition, type MessageFilters,
} from "../../utils/advancedFilters";
import { action, input, InvestigationDialog, muted, primary, SavedSearches } from "./InvestigationDialog";

const newCondition: Condition = { field: "property", operator: "equals", key: "", value: "" };
const labels = {
  messageId: "explorer.properties.messageId", deadLetterReason: "explorer.properties.deadLetterReason",
  deadLetterErrorDescription: "explorer.properties.deadLetterDescription", body: "explorer.properties.body",
  correlationId: "explorer.properties.correlationId", subject: "explorer.properties.subject",
  sequenceNumber: "explorer.properties.sequenceNumber", contentType: "explorer.properties.contentType",
  source: "explorer.properties.source", sessionId: "explorer.rules.sessionId",
  enqueuedTimeUtc: "explorer.properties.enqueuedTime", expiresAtUtc: "explorer.properties.expiresAt",
  property: "investigations.property", json: "investigations.json", deliveryCount: "investigations.deliveryCount",
  partitionKey: "investigations.partitionKey", state: "investigations.state", traceParent: "investigations.traceParent",
};

function ConditionRow({ term, onChange, remove }: {
  term: Condition; onChange: (term: Condition) => void; remove: () => void;
}) {
  const { t } = useTranslation();
  const { field, operator, key, value } = term;
  const keyed = field === "property" || field === "json";
  const keyLabel = t(field === "property" ? "investigations.propertyName" : "investigations.path");
  return (
    <div className="flex items-center gap-2">
      <select className={input + " w-1/4"} aria-label={t("investigations.field")} value={field}
        onChange={(event) => {
          const next = event.target.value as Condition["field"];
          onChange({ ...newCondition, field: next, value: next === "source" ? "dlq" : "" });
        }}>
        {fields.map((item) => <option key={item} value={item}>{t(labels[item])}</option>)}
      </select>
      {keyed && <input value={key} className={input + " flex-1"} aria-label={keyLabel} placeholder={keyLabel}
        onChange={(event) => onChange({ ...term, key: event.target.value })} />}
      <select className={input + " w-1/5"} aria-label={t("investigations.operator")} value={operator} disabled={field === "source"}
        onChange={(event) => {
          const next = event.target.value as Condition["operator"];
          onChange({ ...term, operator: next, value: next === "exists" || next === "missing" ? "" : value });
        }}>
        {operators.map((item) => <option key={item} value={item}>{t("investigations." + item)}</option>)}
      </select>
      {field === "source" ? (
        <select className={input + " flex-1"} aria-label={t("investigations.value")} value={value}
          onChange={(event) => onChange({ ...term, value: event.target.value })}>
          <option value="dlq">{t("modeSelector.dlq")}</option>
          <option value="normal">{t("modeSelector.normal")}</option>
        </select>
      ) : operator === "exists" || operator === "missing" ? (
        <span className="flex-1" />
      ) : (
        <input value={value} className={input + " flex-1"} aria-label={t("investigations.value")} placeholder={t("investigations.value")}
          onChange={(event) => onChange({ ...term, value: event.target.value })} />
      )}
      <button type="button" className="bm-icon-button" onClick={remove} aria-label={t("investigations.removeCondition")}><Icon name="trash" size={15} /></button>
    </div>
  );
}

export function AdvancedFiltersModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const connectionId = useAppStore((s) => s.activeConnectionId);
  const [draft, setDraft] = useState(() => useAppStore.getState().gridFilters);
  const { conditions, match } = draft.advanced ?? { match: "all", conditions: [] };
  const valid = conditions.every(validCondition);
  const update = (items: Condition[], logic: AdvancedFilter["match"] = match) =>
    setDraft({ ...draft, advanced: { match: logic, conditions: items } });
  const apply = (filters: MessageFilters) => {
    useAppStore.getState().setGridFilters(filters);
    onClose();
  };

  return (
    <InvestigationDialog icon="filter" title={t("investigations.advanced")} onClose={onClose}>
      {connectionId && <SavedSearches connectionId={connectionId} kind="grid" schema={messageFiltersSchema}
        draft={valid ? draft : null} onLoad={setDraft} />}
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (valid) apply(draft); }}>
        <p className={muted}>{t("investigations.gridScope")}</p>
        <div className="grid grid-cols-2 items-end gap-3 md:grid-cols-4">
          {(["messageId", "deadLetterReason", "deadLetterErrorDescription", "body"] as const).map((key) =>
            <label key={key} className="bm-label">
              {t(labels[key])}
              <input className={input} data-dialog-initial-focus={key === "messageId" ? "" : undefined}
                value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} />
            </label>)}
        </div>
        <div className="flex items-center gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-700">
          <h3 className="mr-auto text-[13px] font-semibold">{t("investigations.conditions")}</h3>
          <select className={input} value={match} aria-label={t("investigations.match")}
            onChange={(event) => update(conditions, event.target.value as AdvancedFilter["match"])}>
            <option value="all">{t("investigations.all")}</option>
            <option value="any">{t("investigations.any")}</option>
          </select>
          <button type="button" className={action} disabled={conditions.length >= MAX_CONDITIONS}
            onClick={() => update([...conditions, newCondition])}>{t("investigations.add")}</button>
        </div>
        {conditions.length > 0 && <div className="space-y-2 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-800/60">
          {conditions.map((term, index) =>
            <ConditionRow key={index} term={term}
              onChange={(next) => update(conditions.map((item, i) => i === index ? next : item))}
              remove={() => update(conditions.filter((_, i) => i !== index))} />)}
        </div>}
        {conditions.length > 0 && <p className={muted}>{t("investigations.help")}</p>}
        {!valid && <p role="status" className="text-amber-700 dark:text-amber-300">{t("investigations.invalid")}</p>}
        <div className="flex items-center justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-700">
          <button type="button" className={action + " mr-auto"} onClick={() => setDraft(emptyFilters)}>{t("investigations.reset")}</button>
          <button type="button" className={action} onClick={onClose}>{t("explorer.toolbar.cancel")}</button>
          <button type="submit" className={primary} disabled={!valid}>{t("investigations.apply")}</button>
        </div>
      </form>
    </InvestigationDialog>
  );
}
