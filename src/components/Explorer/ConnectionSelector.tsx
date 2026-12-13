import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useConnections } from "../../hooks/useConnections";
import { selectActiveConnection, useAppStore } from "../../store/appStore";
import { groupConnections } from "../../utils/connection";
import { Icon } from "../Common/Icon";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { isProduction } from "./WriteConfirmation";
import logo from "../../../src-tauri/icons/128x128@2x.png";

export function ConnectionList({ onClose }: { onClose?: () => void }) {
  const { t } = useTranslation();
  const connections = useAppStore(state => state.connections);
  const activeId = useAppStore(state => state.activeConnectionId);
  const { setActive } = useConnections();
  const [search, setSearch] = useState("");
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState("");
  const term = search.trim().toLowerCase();
  const filtered = connections.filter(profile =>
    profile.name.toLowerCase().includes(term) || profile.environment?.toLowerCase().includes(term));
  const groups = groupConnections(filtered);

  const select = async (id: string) => {
    if (pending) return;
    setPending(id);
    setError("");
    try {
      await setActive(id);
      onClose?.();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setPending(undefined);
    }
  };

  return (
    <div className="flex min-h-0 w-full flex-col overflow-hidden rounded-lg border border-zinc-200 bg-white text-left dark:border-zinc-700 dark:bg-zinc-900"
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        if (search) setSearch("");
        else onClose?.();
      }}>
      <div className="relative border-b border-zinc-200 p-2 dark:border-zinc-700">
        <Icon name="search" size={14} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500 dark:text-zinc-400" />
        <input autoFocus={!!onClose} type="text" value={search} onChange={event => setSearch(event.target.value)}
          aria-label={t("explorer.toolbar.searchConnections")} placeholder={t("explorer.toolbar.searchConnections")}
          className="bm-field w-full border-transparent bg-zinc-50 pl-8 shadow-none dark:border-transparent dark:bg-zinc-800" />
      </div>
      {error && <p role="alert" className="break-words px-3 pt-2 text-xs text-red-700 dark:text-red-300">{error}</p>}
      <div role={onClose ? "menu" : "group"} aria-label={t("explorer.grid.emptySelectConnection")}
        className="max-h-[42vh] overflow-y-auto p-1">
        {!filtered.length && <p className="bm-muted px-3 py-3">{t("explorer.toolbar.noSearchResults")}</p>}
        {groups.map(({ key, items }) => (
          <div key={key}>
            {items.map(profile => (
              <button type="button" key={profile.id} role={onClose ? "menuitem" : undefined}
                disabled={!!pending} onClick={() => void select(profile.id)}
                className={"flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-xs transition-colors focus-visible:-outline-offset-2 disabled:opacity-60 " +
                  (profile.id === activeId ? "bg-azure-50 text-azure-800 dark:bg-azure-900/40 dark:text-azure-200"
                    : "hover:bg-zinc-100 dark:hover:bg-zinc-800")}>
                <EnvironmentBadge connection={profile} />
                <span className="min-w-0 flex-1 break-words font-medium">{profile.name}</span>
                {profile.readOnly && <span className="bm-muted flex shrink-0 items-center gap-1">
                  <Icon name="lock" size={12} />{t("connectionAuth.readOnly")}
                </span>}
                <Icon name={pending === profile.id ? "loader" : profile.id === activeId ? "present" : "chevronRight"}
                  size={14} className={pending === profile.id ? "shrink-0 animate-spin" : "shrink-0 text-zinc-500 dark:text-zinc-400"} />
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ConnectionSelector() {
  const { t } = useTranslation();
  const conn = useAppStore(selectActiveConnection);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  if (!conn) return (
    <div className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
      <img src={logo} alt="" className="size-8" />Busman
    </div>
  );

  return (
    <div ref={containerRef} className="relative min-w-0 max-w-[58%]"
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
      <button type="button" ref={triggerRef} onClick={() => setOpen(!open)}
        aria-haspopup="menu" aria-expanded={open} title={conn.name}
        className="bm-button max-w-full gap-2">
        <Icon name="server" size={15} className="shrink-0 text-azure-700 dark:text-azure-400" />
        {isProduction(conn)
          ? <strong className="shrink-0 rounded bg-red-700 px-1.5 py-0.5 text-[10px] tracking-wide text-white">{t("safety.production")}</strong>
          : <EnvironmentBadge connection={conn} />}
        <span className="min-w-0 truncate">{conn.name}</span>
        <Icon name="chevronDown" size={14} className="ml-1 shrink-0 text-zinc-500 dark:text-zinc-400" />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-[28rem] rounded-lg shadow-xl">
          <ConnectionList onClose={() => { setOpen(false); triggerRef.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}
