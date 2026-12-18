import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { version as APP_VERSION } from "../../../package.json";
import { useAppStore } from "../../store/appStore";
import type { SettingsTab } from "../../store/appStore";
import { Icon } from "../Common/Icon";
import type { IconName } from "../Common/Icon";
import { ButtonGroup, ToggleSwitch } from "../Common/FormControls";
import type { ButtonGroupOption } from "../Common/FormControls";
import { ConnectionsPanel } from "./ConnectionsPanel";
import { useEscapeKey } from "../../hooks/useEscapeKey";
import { useDialogFocus } from "../../hooks/useDialogFocus";

// ─── Section constants ────────────────────────────────────────────────────────

const SECTION_CARD =
  "divide-y divide-zinc-200 dark:divide-zinc-700";
const ROW = "flex items-center justify-between gap-3 py-2";
const LABEL = "text-xs text-zinc-600 dark:text-zinc-300";

// ─── Tab definitions ──────────────────────────────────────────────────────────

const TABS: { id: SettingsTab; labelKey: string; icon: IconName }[] = [
  { id: "connections", labelKey: "explorer.settingsModal.tabs.connections", icon: "server" },
  { id: "appearance", labelKey: "explorer.settingsModal.tabs.appearance", icon: "sun" },
  { id: "autoRefresh", labelKey: "explorer.settingsModal.tabs.autoRefresh", icon: "refresh" },
  { id: "operations", labelKey: "explorer.settingsModal.tabs.operations", icon: "alertTriangle" },
  { id: "notifications", labelKey: "explorer.settingsModal.tabs.notifications", icon: "bell" },
];

// ─── Button group options ─────────────────────────────────────────────────────

const LANG_OPTIONS: ButtonGroupOption<"en" | "es">[] = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
];

const INTERVAL_OPTIONS: ButtonGroupOption<15 | 30 | 60>[] = [
  { value: 15, label: "15s" },
  { value: 30, label: "30s" },
  { value: 60, label: "60s" },
];

// ─── Panels ───────────────────────────────────────────────────────────────────

function AppearancePanel() {
  const { t } = useTranslation();
  const { isDark, setIsDark, language, setLanguage } = useAppStore();
  const themeOptions: ButtonGroupOption<"light" | "dark">[] = [
    { value: "light", label: <Icon name="sun" size={12} />, ariaLabel: t("explorer.settingsModal.lightTheme") },
    { value: "dark", label: <Icon name="moon" size={12} />, ariaLabel: t("explorer.settingsModal.darkTheme") },
  ];

  return (
    <div className="px-5 py-4">
      <div className={SECTION_CARD}>
        <div className={ROW}>
          <span className={LABEL}>{t("explorer.settingsModal.theme")}</span>
          <ButtonGroup
            options={themeOptions}
            value={isDark ? "dark" : "light"}
            onChange={(value) => setIsDark(value === "dark")}
          />
        </div>
        <div className={ROW}>
          <span className={LABEL}>{t("explorer.settingsModal.language")}</span>
          <ButtonGroup options={LANG_OPTIONS} value={language} onChange={setLanguage} />
        </div>
      </div>
    </div>
  );
}

function AutoRefreshPanel() {
  const { t } = useTranslation();
  const {
    autoRefreshEnabled, setAutoRefreshEnabled,
    autoRefreshInterval, setAutoRefreshInterval,
    sparklineEnabled, setSparklineEnabled,
  } = useAppStore();

  return (
    <div className="px-5 py-4">
      <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-2">
        {t("explorer.settingsModal.autoRefreshDescription")}
      </p>
      <div className={SECTION_CARD}>
        <div className={ROW}>
          <span className={LABEL}>{t("explorer.settingsModal.enabled")}</span>
          <ToggleSwitch
            enabled={autoRefreshEnabled}
            onToggle={() => setAutoRefreshEnabled(!autoRefreshEnabled)}
            ariaLabel={
              autoRefreshEnabled
                ? t("explorer.settingsModal.autoRefreshEnabledAria")
                : t("explorer.settingsModal.autoRefreshDisabledAria")
            }
          />
        </div>
        <div className={ROW}>
          <span className={LABEL}>{t("explorer.settingsModal.interval")}</span>
          <ButtonGroup
            options={INTERVAL_OPTIONS}
            value={autoRefreshInterval}
            onChange={setAutoRefreshInterval}
            disabled={!autoRefreshEnabled}
            className="transition-opacity"
          />
        </div>
        <div className={ROW}>
          <span className={LABEL}>{t("explorer.settingsModal.sparklineEnabled")}</span>
          <ToggleSwitch
            enabled={sparklineEnabled}
            onToggle={() => setSparklineEnabled(!sparklineEnabled)}
            ariaLabel={
              sparklineEnabled
                ? t("explorer.settingsModal.sparklineEnabledAria")
                : t("explorer.settingsModal.sparklineDisabledAria")
            }
          />
        </div>
      </div>
    </div>
  );
}

function OperationsPanel() {
  const { t } = useTranslation();
  const { confirmOperations, setConfirmOperations } = useAppStore();
  const label = t("explorer.settingsModal.confirmOperations");
  return (
    <div className="px-5 py-4">
      <div className={ROW}>
        <span className={LABEL}>{label}</span>
        <ToggleSwitch enabled={confirmOperations} onToggle={() => setConfirmOperations(!confirmOperations)} ariaLabel={label} />
      </div>
      <p className="text-xs text-zinc-600 dark:text-zinc-400">{t("explorer.settingsModal.confirmOperationsHint")}</p>
    </div>
  );
}

function NotificationsPanel() {
  const { t } = useTranslation();
  const { dlqNotificationsEnabled, setDlqNotificationsEnabled } = useAppStore();

  return (
    <div className="px-5 py-4">
      <p className="text-xs text-zinc-600 dark:text-zinc-400 mb-2">
        {t("explorer.settingsModal.dlqAlertsDescription")}
      </p>
      <div className={SECTION_CARD}>
        <div className={ROW}>
          <span className={LABEL}>{t("explorer.settingsModal.dlqAlerts")}</span>
          <ToggleSwitch
            enabled={dlqNotificationsEnabled}
            onToggle={() => setDlqNotificationsEnabled(!dlqNotificationsEnabled)}
            ariaLabel={
              dlqNotificationsEnabled
                ? t("explorer.settingsModal.dlqNotificationsEnabledAria")
                : t("explorer.settingsModal.dlqNotificationsDisabledAria")
            }
          />
        </div>
      </div>
    </div>
  );
}

// ─── Settings modal ───────────────────────────────────────────────────────────

export function SettingsModal() {
  const { t } = useTranslation();
  const { settingsTab, setSettingsTab, setIsSettingsModalOpen, setIsAboutModalOpen } = useAppStore();
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  const close = () => setIsSettingsModalOpen(false);
  useEscapeKey(close);
  useDialogFocus(dialogRef);

  const handleTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? TABS.length - 1
        : event.key === "ArrowDown"
          ? (index + 1) % TABS.length
          : (index - 1 + TABS.length) % TABS.length;
    setSettingsTab(TABS[nextIndex].id);
    document.getElementById(`settings-tab-${TABS[nextIndex].id}`)?.focus();
  };

  return (
    <div
      ref={overlayRef}
      className="bm-overlay"
      onClick={(e) => {
        if (e.target === overlayRef.current) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        tabIndex={-1}
        className="bm-dialog h-[min(40rem,92vh)] max-w-[52rem]"
      >
        {/* Header */}
        <div className="bm-dialog-head">
          <h2 id="settings-modal-title" className="flex items-center gap-2.5">
            <Icon name="settings" size={18} className="text-azure-700 dark:text-azure-400" />
            {t("explorer.settingsModal.title")}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label={t("connections.close")}
            className="bm-icon-button"
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="flex flex-1 min-h-0">
          {/* Left rail */}
          <div
            role="tablist"
            aria-orientation="vertical"
            aria-label={t("explorer.settingsModal.title")}
            className="w-44 shrink-0 space-y-1 border-r border-zinc-200 bg-zinc-50 p-2 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {TABS.map((tab, index) => (
              <button
                key={tab.id}
                id={`settings-tab-${tab.id}`}
                role="tab"
                aria-selected={settingsTab === tab.id}
                aria-controls="settings-tab-panel"
                tabIndex={settingsTab === tab.id ? 0 : -1}
                data-dialog-initial-focus={settingsTab === tab.id ? "true" : undefined}
                onClick={() => setSettingsTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
                className={[
                  "flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-xs transition-colors",
                  settingsTab === tab.id
                    ? "bg-azure-100/80 font-medium text-azure-800 dark:bg-azure-900/50 dark:text-azure-200"
                    : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800",
                ].join(" ")}
              >
                <Icon name={tab.icon} size={13} />
                {t(tab.labelKey)}
              </button>
            ))}
          </div>

          {/* Tab panel */}
          <div
            id="settings-tab-panel"
            role="tabpanel"
            aria-labelledby={`settings-tab-${settingsTab}`}
            className="min-h-0 min-w-0 flex-1 flex flex-col overflow-y-auto"
          >
            {settingsTab === "connections" && <ConnectionsPanel />}
            {settingsTab === "appearance" && <AppearancePanel />}
            {settingsTab === "autoRefresh" && <AutoRefreshPanel />}
            {settingsTab === "operations" && <OperationsPanel />}
            {settingsTab === "notifications" && <NotificationsPanel />}
          </div>
        </div>

        {/* Footer */}
        <div className="bm-dialog-foot justify-between">
          <button
            onClick={() => setIsAboutModalOpen(true)}
            className="flex items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 hover:text-azure-primary transition-colors"
          >
            <span>{t("about.title")}</span>
            <span className="text-[10px] text-zinc-400">v{APP_VERSION}</span>
          </button>
          <button
            onClick={close}
            className="bm-button"
          >
            {t("explorer.settingsModal.done")}
          </button>
        </div>
      </div>
    </div>
  );
}
