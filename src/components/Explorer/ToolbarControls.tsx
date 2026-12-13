import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { WriteConfirmation } from "./WriteConfirmation";
import type { Connection, QueueMode } from "../../types";
import { Icon } from "../Common/Icon";

// ─── Toolbar button ───────────────────────────────────────────────────────────

interface ToolbarButtonProps {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  primary?: boolean;
  active?: boolean;
}

export function ToolbarButton({ label, icon, onClick, disabled, title, primary, active }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-pressed={active}
      className={primary ? "bm-primary" : "bm-button aria-pressed:border-azure-600 aria-pressed:bg-azure-50 aria-pressed:text-azure-700 dark:aria-pressed:border-azure-500 dark:aria-pressed:bg-azure-900/40 dark:aria-pressed:text-azure-200"}
    >
      {icon}
      {label}
    </button>
  );
}

// ─── Confirm modal ────────────────────────────────────────────────────────────

interface ConfirmModalProps {
  title: string;
  message: ReactNode;
  connection?: Connection | null;
  target?: string;
  requireTypedTarget?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({ title, message, danger, onConfirm, onCancel, connection, target, requireTypedTarget, disabled }: ConfirmModalProps) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [approved, setApproved] = useState(false);
  useDialogFocus(dialog);
  useEscapeKey(onCancel);

  return (
    <div
      className="bm-overlay"
      onClick={(e) => e.target === e.currentTarget && onCancel()}
    >
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId} className="bm-dialog max-w-md">
        <div className="bm-dialog-head">
          <h2 id={titleId} className={[
            "text-sm font-semibold flex items-center gap-2",
            danger ? "text-red-600 dark:text-red-400" : "text-amber-600 dark:text-amber-400",
          ].join(" ")}>
            <Icon name={danger ? "trash" : "move"} size={15} />
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("connections.close")}
            className="bm-icon-button"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="min-h-0 space-y-3 overflow-auto px-5 py-4">
          <div className="space-y-2 text-xs text-zinc-600 dark:text-zinc-300">{message}</div>
          {target && <WriteConfirmation key={target} connection={connection} target={target}
            requireTypedTarget={requireTypedTarget} onChange={setApproved} />}
        </div>

        <div className="bm-dialog-foot">
          <button
            type="button"
            onClick={onCancel}
            className="bm-button"
          >
            {t("explorer.toolbar.cancel")}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={disabled || (!!target && !approved)}
            className={[
              "bm-primary",
              danger ? "border-red-700 bg-red-700 enabled:hover:bg-red-800 dark:border-red-700 dark:bg-red-700 dark:enabled:hover:bg-red-800" : "border-amber-700 bg-amber-700 enabled:hover:bg-amber-800 dark:border-amber-700 dark:bg-amber-700 dark:enabled:hover:bg-amber-800",
            ].join(" ")}
          >
            {t("explorer.toolbar.confirm")}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── More Actions Dropdown ─────────────────────────────────────────────────────

interface MoreActionsDropdownProps {
  readOnly?: boolean;
  onMove: () => void;
  onReceive: () => void;
  onReplay: () => void;
  onRepublish: () => void;
  onManageRules: () => void;
  disabled: boolean;
  canReplay: boolean;
  canRepublish: boolean;
  canManageRules: boolean;
}

export function MoreActionsDropdown({ readOnly, onMove, onReceive, onReplay, onRepublish, onManageRules, disabled, canReplay, canRepublish, canManageRules }: MoreActionsDropdownProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        className="bm-button"
        title={t("explorer.toolbar.moreActions")}
      >
        <Icon name="moreHorizontal" size={16} />
        <span>{t("explorer.toolbar.more")}</span>
        <Icon name="chevronDown" size={10} className="opacity-50" />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 top-full mt-2 w-48 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 shadow-lg z-50 overflow-hidden animate-fade-in">
          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => { onMove(); setOpen(false); }}
              disabled={disabled || readOnly}
              title={t("explorer.toolbar.moveTitle")}
              className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed dark:text-zinc-200"
            >
              <Icon name="move" size={14} />
              {t("explorer.toolbar.move")}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => { onReceive(); setOpen(false); }}
              disabled={disabled || readOnly}
              title={t("explorer.toolbar.receiveTitle")}
              className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Icon name="box" size={14} />
              {t("explorer.toolbar.receive")}
            </button>
            {canReplay && (
              <button
                type="button"
                role="menuitem"
                onClick={() => { onReplay(); setOpen(false); }}
                disabled={disabled || readOnly}
                title={t("explorer.toolbar.replayTitle")}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-900/20 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Icon name="move" size={14} />
                {t("explorer.toolbar.replay")}
              </button>
            )}
            {canRepublish && (
              <button
                type="button"
                role="menuitem"
                onClick={() => { onRepublish(); setOpen(false); }}
                disabled={disabled || readOnly}
                title={t("explorer.toolbar.republishTitle")}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-900/20 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Icon name="send" size={14} />
                {t("explorer.toolbar.republish")}
              </button>
            )}
            {canManageRules && (
              <button
                type="button"
                role="menuitem"
                onClick={() => { onManageRules(); setOpen(false); }}
                disabled={disabled}
                title={t("explorer.toolbar.manageRulesTitle")}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-left hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed dark:text-zinc-200"
              >
                <Icon name="settings" size={14} />
                {t("explorer.toolbar.manageRules")}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Mode selector ────────────────────────────────────────────────────────────

const MODES: QueueMode[] = ["dlq", "normal", "both"];

interface ModeSelectorProps {
  value: QueueMode;
  onChange: (m: QueueMode) => void;
}

export function ModeSelector({ value, onChange }: ModeSelectorProps) {
  const { t } = useTranslation();
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 rounded-lg bg-zinc-200/70 p-0.5 dark:bg-zinc-800">
      {MODES.map((m) => (
        <button
          type="button"
          key={m}
          onClick={() => onChange(m)}
          aria-pressed={value === m}
          className={[
            "h-full rounded-md px-2.5 text-xs font-medium transition-colors",
            value === m
              ? "bg-white text-azure-700 shadow-sm ring-1 ring-zinc-950/5 dark:bg-zinc-600 dark:text-white"
              : "text-zinc-600 hover:bg-white/60 dark:text-zinc-300 dark:hover:bg-zinc-700",
          ].join(" ")}
        >
          {t(`modeSelector.${m}`)}
        </button>
      ))}
    </div>
  );
}
