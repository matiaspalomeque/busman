import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { z } from "zod";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { type SearchKind, useSavedSearches } from "../../hooks/useSavedSearches";
import { Icon, type IconName } from "../Common/Icon";

export const input = "bm-field";
export const action = "bm-button";
export const primary = "bm-primary";
export const muted = "bm-muted";

export function InvestigationDialog({ title, icon, scope, onClose, children }: {
  title: string; icon: IconName; scope?: string; onClose: () => void; children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const scopeId = useId();
  const [showScope, setShowScope] = useState(false);
  useDialogFocus(dialog, onClose);
  return createPortal(
    <div className="bm-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="bm-dialog max-w-[58rem]">
        <div className="bm-dialog-head">
          <Icon name={icon} size={19} className="shrink-0 text-azure-700 dark:text-azure-400" />
          <h2 id={titleId}>{title}</h2>
          {scope && <button type="button" aria-expanded={showScope} aria-controls={scopeId}
            onClick={() => setShowScope(!showScope)}
            title={t("investigations.scope")}
            className="bm-muted flex items-center gap-1.5 rounded-md px-2 py-1.5 hover:bg-zinc-100 aria-expanded:bg-zinc-100 dark:hover:bg-zinc-800 dark:aria-expanded:bg-zinc-800">
            {t("connectionAuth.readOnly")} <Icon name="info" size={14} />
          </button>}
          <button type="button" aria-label={t("explorer.properties.close")} onClick={onClose}
            className="bm-icon-button"><Icon name="close" size={17} /></button>
        </div>
        {scope && <p id={scopeId} hidden={!showScope}
          className="shrink-0 border-b border-zinc-200 bg-zinc-50 px-5 py-2 leading-5 dark:border-zinc-700 dark:bg-zinc-800">
          {scope}
        </p>}
        <div className="min-h-0 space-y-4 overflow-auto p-5">{children}</div>
      </div>
    </div>, document.body,
  );
}

export function SavedSearches<T>({ connectionId, kind, schema, draft, onLoad }: {
  connectionId: string; kind: SearchKind; schema: z.ZodType<T>; draft: T | null; onLoad: (query: T) => void;
}) {
  const { t } = useTranslation();
  const { saved, name, setName, selected, setSelected, failed, existing, save, remove } =
    useSavedSearches(connectionId, kind, schema);

  return (
    <details className="group rounded-lg border border-zinc-200 bg-zinc-50/80 dark:border-zinc-700 dark:bg-zinc-800/50">
      <summary tabIndex={0} className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 font-medium text-zinc-700 hover:text-azure-700 dark:text-zinc-300 dark:hover:text-azure-300 [&::-webkit-details-marker]:hidden">
        <Icon name="bookmark" size={14} />{t("investigations.saved")}
        {!!saved.length && <span className="bm-muted">{saved.length}</span>}
        <Icon name="chevronDown" size={14} className="ml-auto group-open:rotate-180" />
      </summary>
      <div className="space-y-2 px-3 pb-3 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={t("investigations.saved")} value={selected} className="bm-field flex-1"
            onChange={(event) => {
              const item = saved.find((entry) => entry.name === event.target.value);
              setSelected(event.target.value);
              if (item) onLoad(item.query);
            }}>
            <option value="">{t("investigations.saved")}</option>
            {saved.map((item) => <option key={item.name}>{item.name}</option>)}
          </select>
          <button className={action} type="button" disabled={!selected} onClick={remove}>{t("investigations.remove")}</button>
          <input className="bm-field ml-2 flex-1" value={name} maxLength={80} aria-label={t("investigations.name")}
            placeholder={t("investigations.name")} onChange={(event) => setName(event.target.value)} />
          <button type="button" className={action} disabled={!draft || !name.trim() || existing}
            onClick={() => draft && save(draft)}>
            {t("investigations.save")}
          </button>
        </div>
        <p className={muted}>{t("investigations.storage")}</p>
        {existing && <p role="status">{t("investigations.duplicate")}</p>}
        {failed && <p role="alert">{t("investigations.saveError")}</p>}
      </div>
    </details>
  );
}
