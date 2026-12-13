import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useScript } from "../../hooks/useScript";
import { executeOperation, type SendPayload } from "../../utils/executeOperation";
import { REPLAY_RUN_ID_PROPERTY } from "../../utils/messageOperation";
import { base64ByteLength } from "../../utils/base64";
import { WriteConfirmation } from "./WriteConfirmation";
import { useAppStore, selectActiveConnection } from "../../store/appStore";
import { EnvironmentBadge } from "./EnvironmentBadge";
import { Icon } from "../Common/Icon";
import { formatBodyJson } from "../../utils/messageBody";
import { useDialogFocus } from "../../hooks/useDialogFocus";
import { useMessageTemplates, type MessageTemplate } from "../../hooks/useMessageTemplates";
import type { ExplorerSelection } from "../../types";
import { QueuePropertiesSchema, safeInvoke } from "../../schemas/ipc";

interface AppProperty {
  key: string;
  value: unknown;
}

function propertyRows(properties?: Record<string, unknown>): AppProperty[] {
  return Object.entries(properties ?? {}).filter(([key]) => key !== REPLAY_RUN_ID_PROPERTY).map(([key, value]) => ({ key, value }));
}

function extractSendTarget(sel: ExplorerSelection): { entityName: string; entityType: "Queue" | "Topic" } {
  if (sel.kind === "queue") {
    return { entityName: sel.queueName, entityType: "Queue" };
  }
  if (sel.kind === "subscription") {
    return { entityName: sel.topicName, entityType: "Topic" };
  }
  return { entityName: "", entityType: "Queue" };
}

export function SendMessageModal() {
  const { t } = useTranslation();
  const conn = useAppStore(selectActiveConnection);
  const {
    explorerSelection,
    entityProperties,
    sendDraft,
    setSendDraft,
    setIsSendModalOpen,
  } = useAppStore();

  const { runOperation } = useScript();
  const [initialTarget] = useState(() => extractSendTarget(explorerSelection));
  const [approved, setApproved] = useState(false);
  const [bodyEncoding, setBodyEncoding] = useState(sendDraft?.bodyEncoding ?? "utf8");
  const [approvalKey, setApprovalKey] = useState(0);
  const generation = useAppStore.getState().connectionGeneration;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [entityName, setEntityName] = useState(initialTarget.entityName);
  const [body, setBody] = useState(sendDraft?.body ?? "");
  const [contentType, setContentType] = useState(sendDraft?.contentType ?? (bodyEncoding === "base64" ? "application/octet-stream" : "application/json"));
  const [subject, setSubject] = useState(sendDraft?.subject ?? "");
  const [messageId, setMessageId] = useState("");
  const [correlationId, setCorrelationId] = useState(sendDraft?.correlationId ?? "");
  const [sessionId, setSessionId] = useState(sendDraft?.sessionId ?? "");
  const [scheduled, setScheduled] = useState("");
  const [appProps, setAppProps] = useState(() => propertyRows(sendDraft?.applicationProperties));
  const applicationProperties = Object.fromEntries(
    appProps.filter(({ key }) => key.trim() && key.trim() !== REPLAY_RUN_ID_PROPERTY).map(({ key, value }) => [key.trim(), value])
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [sending, setSending] = useState(false);

  // ─── Templates ──────────────────────────────────────────────────────────────
  const { templates, saveTemplate, deleteTemplate } = useMessageTemplates();
  const [tplDropdownOpen, setTplDropdownOpen] = useState(false);
  const [tplName, setTplName] = useState<string | null>(null);
  const [saveFlash, setSaveFlash] = useState(false);
  const tplDropdownRef = useRef<HTMLDivElement>(null);
  const restoreSaveFocus = useRef(false);
  const saveFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (saveFlashTimer.current) clearTimeout(saveFlashTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!tplDropdownOpen) return;
    const handler = (e: MouseEvent) => {
      if (tplDropdownRef.current && !tplDropdownRef.current.contains(e.target as Node)) {
        setTplDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [tplDropdownOpen]);

  const loadTemplate = (tpl: MessageTemplate) => {
    setBody(tpl.body);
    setBodyEncoding(tpl.bodyEncoding ?? "utf8");
    setContentType(tpl.contentType ?? (tpl.bodyEncoding === "base64" ? "application/octet-stream" : "application/json"));
    setSubject(tpl.subject ?? "");
    setCorrelationId(tpl.correlationId ?? "");
    setSessionId(tpl.sessionId ?? "");
    setAppProps(propertyRows(tpl.applicationProperties));
    setTplDropdownOpen(false);
  };

  const finishNaming = () => {
    restoreSaveFocus.current = true;
    setTplName(null);
  };

  const handleSaveTemplate = () => {
    if (!tplName?.trim()) return;
    saveTemplate(
      tplName,
      {
        body, bodyEncoding,
        contentType: contentType || undefined,
        subject: subject || undefined,
        correlationId: correlationId || undefined,
        sessionId: sessionId || undefined,
        applicationProperties: Object.keys(applicationProperties).length > 0 ? applicationProperties : undefined,
      },
    );
    finishNaming();
    if (saveFlashTimer.current) clearTimeout(saveFlashTimer.current);
    setSaveFlash(true);
    saveFlashTimer.current = setTimeout(() => setSaveFlash(false), 2200);
  };

  const overlayRef = useRef<HTMLDivElement>(null);

  // Clear draft on mount
  useEffect(() => {
    setSendDraft(null);
  }, [setSendDraft]);

  const close = () => {
    setIsSendModalOpen(false);
    setSendDraft(null);
  };

  const dialog = useRef<HTMLDivElement>(null);
  useDialogFocus(dialog, () => {
    if (tplDropdownOpen) {
      setTplDropdownOpen(false);
      tplDropdownRef.current?.querySelector("button")?.focus();
    } else if (tplName !== null) {
      finishNaming();
    } else {
      close();
    }
  });

  const handleSend = async () => {
    if (!approved || !conn || conn.readOnly || sending || !entityName.trim()) return;
    if (bodyEncoding === "base64" && base64ByteLength(body) == null) {
      setStatus({ ok: false, text: t("safety.invalidBase64") });
      return;
    }
    if (appProps.some(({ key }) => key.trim() === REPLAY_RUN_ID_PROPERTY)) {
      setStatus({ ok: false, text: t("safety.reserved") });
      return;
    }

    const runId = crypto.randomUUID();
    const deadlineUnixMs = Date.now() + 60_000;
    const targetName = entityName.trim();

    const message: SendPayload = {
      body, bodyEncoding,
      contentType: contentType || undefined,
      subject: subject || undefined,
      messageId: messageId || crypto.randomUUID(),
      correlationId: correlationId || undefined,
      sessionId: sessionId || undefined,
      scheduledEnqueueTimeUtc: scheduled
        ? new Date(scheduled).toISOString()
        : undefined,
      applicationProperties: Object.keys(applicationProperties).length > 0 ? applicationProperties : undefined,
    };

    setSending(true);
    setStatus(null);

    try {
      if (initialTarget.entityType === "Queue") {
        let requiresSession: boolean;
        if (
          entityProperties?.kind === "queue" &&
          entityProperties.data.name === targetName
        ) {
          requiresSession = entityProperties.data.requiresSession === true;
        } else {
          try {
            const properties = await safeInvoke(
              "get_queue_properties",
              QueuePropertiesSchema,
              { args: { connectionId: conn.id, queueName: targetName } },
            );
            requiresSession = properties.requiresSession === true;
          } catch (error) {
            throw new Error(
              t("explorer.sendModal.sessionValidationFailed", { error: String(error) }),
            );
          }
        }
        if (requiresSession && sessionId.trim() === "") {
          setShowAdvanced(true);
          setStatus({
            ok: false,
            text: t("explorer.sendModal.sessionRequired", { entity: targetName }),
          });
          return;
        }
      }

      if (!mounted.current) return;
      if (generation !== useAppStore.getState().connectionGeneration) throw new Error(t("safety.changed"));
      if (Date.now() >= deadlineUnixMs) throw new Error(t("explorer.sendModal.sessionValidationFailed", { error: "Timeout" }));
      const result = await executeOperation(runOperation, "send_message", {
        entityName: targetName, entityKind: initialTarget.entityType === "Topic" ? "topic" : "queue",
        connectionId: conn.id, message, deadlineUnixMs,
      }, { runId, scope: "atomic" });
      setApprovalKey(key => key + 1);
      if (result.exitCode === -2) {
        setStatus({ ok: false, text: t("safety.uncertain", { id: message.messageId }) });
      } else if (result.exitCode !== 0) {
        setStatus({ ok: false, text: result.errorMessage ?? t("explorer.eventLog.statusError") });
      } else {
        setStatus({ ok: true, text: t("explorer.sendModal.success") });
      }
    } catch (err) {
      setStatus({ ok: false, text: String(err) });
    } finally {
      setSending(false);
    }
  };

  const addAppProp = () => setAppProps((p) => [...p, { key: "", value: "" }]);
  const removeAppProp = (i: number) => setAppProps((p) => p.filter((_, idx) => idx !== i));
  const updateAppProp = (i: number, field: "key" | "value", val: string) =>
    setAppProps((p) => p.map((row, idx) => (idx === i ? { ...row, [field]: val } : row)));

  return (
    <div
      ref={overlayRef}
      className="bm-overlay"
      onClick={(e) => {
        if (e.target === overlayRef.current) close();
      }}
    >
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="send-message-title" className="bm-dialog h-[min(42rem,94vh)] max-w-2xl">
        {/* Header */}
        <div className="bm-dialog-head">
          <h2 id="send-message-title" className="flex items-center gap-2.5">
            <Icon name="send" size={18} className="text-azure-700 dark:text-azure-400" />
            {t("explorer.sendModal.title")}
          </h2>
          {conn && <EnvironmentBadge connection={conn} />}
          <button
            onClick={close}
            aria-label={t("explorer.sendModal.close")}
            className="bm-icon-button"
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {/* ── Templates bar ─────────────────────────────────────────────── */}
          <div className="flex items-center gap-2">
            {/* Load template dropdown */}
            <div className="relative flex-1 min-w-0" ref={tplDropdownRef}>
              <button
                type="button"
                onClick={() => setTplDropdownOpen((o) => !o)}
                aria-haspopup="listbox"
                aria-expanded={tplDropdownOpen}
                className="bm-button w-full"
              >
                <Icon name="bookmark" size={12} />
                <span className="flex-1 truncate text-left">
                  {t("explorer.sendModal.templates.loadPlaceholder")}
                </span>
                <Icon name="chevronDown" size={10} />
              </button>

              {tplDropdownOpen && (
                <div className="absolute z-20 top-full left-0 mt-1 w-full min-w-[220px] bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-md shadow-xl overflow-hidden">
                  {templates.length === 0 ? (
                    <p className="px-3 py-2.5 text-xs text-zinc-400 italic">
                      {t("explorer.sendModal.templates.empty")}
                    </p>
                  ) : (
                    <ul role="listbox">
                      {templates.map((tpl) => (
                        <li
                          key={tpl.id}
                          className="group flex items-center gap-1 px-2 py-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <button
                            type="button"
                            className="min-w-0 flex-1 text-left"
                            onClick={() => loadTemplate(tpl)}
                          >
                            <span className="block truncate text-xs font-medium text-azure-dark dark:text-zinc-200">
                              {tpl.name}
                            </span>
                          </button>
                          <button
                            type="button"
                            title={t("explorer.sendModal.templates.delete")}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteTemplate(tpl.id);
                            }}
                            className="flex-shrink-0 p-0.5 rounded opacity-0 group-hover:opacity-100 text-zinc-400 hover:text-red-500 transition-opacity"
                          >
                            <Icon name="trash" size={11} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Save as template */}
            {tplName === null ? (
              <button
                type="button"
                ref={(button) => {
                  if (button && restoreSaveFocus.current) {
                    restoreSaveFocus.current = false;
                    button.focus();
                  }
                }}
                onClick={() => { setTplDropdownOpen(false); setTplName(""); }}
                title={t("explorer.sendModal.templates.save")}
                className="bm-button shrink-0"
              >
                <Icon name="bookmark" size={12} />
                <span className="hidden sm:inline">
                  {t("explorer.sendModal.templates.save")}
                </span>
              </button>
            ) : (
              <div className="flex flex-shrink-0 items-center gap-1">
                <input
                  autoFocus
                  type="text"
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveTemplate();
                  }}
                  placeholder={t("explorer.sendModal.templates.namePlaceholder")}
                  className="w-32 text-xs px-2 py-1.5 rounded border border-azure-primary bg-transparent focus:outline-none focus:ring-1 focus:ring-azure-primary dark:text-zinc-200"
                />
                <button
                  type="button"
                  onClick={handleSaveTemplate}
                  disabled={!tplName.trim()}
                  className="text-xs px-2 py-1.5 rounded bg-azure-primary text-white hover:bg-azure-primary/90 disabled:opacity-40"
                >
                  {t("explorer.sendModal.templates.saveConfirm")}
                </button>
                <button
                  type="button"
                  onClick={finishNaming}
                  className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                >
                  <Icon name="close" size={13} />
                </button>
              </div>
            )}
          </div>

          {/* Divider */}
          <div className="border-t border-zinc-100 dark:border-zinc-800" />

          {/* Entity */}
          <div className="flex flex-col gap-1">
            <label htmlFor="send-entity" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {t("explorer.sendModal.entityName")} <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              id="send-entity"
              value={entityName}
              onChange={(e) => setEntityName(e.target.value)}
              placeholder={t("explorer.sendModal.entityPlaceholder")}
              className="bm-field"
            />
          </div>

          {initialTarget.entityType === "Topic" && <p className="text-xs text-amber-600 dark:text-amber-400">{t("safety.fanout")}</p>}

          {/* Body */}
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-3">
              <label htmlFor="send-body" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">{t("explorer.sendModal.body")}</label>
              <select aria-label={t("safety.encoding")} className="bm-field mr-auto min-h-7 py-1 text-[11px]"
                value={bodyEncoding} onChange={event => setBodyEncoding(event.target.value === "base64" ? "base64" : "utf8")}>
                <option value="utf8">UTF-8</option>
                <option value="base64">{t("safety.binary")}</option>
              </select>
              {bodyEncoding === "utf8" && <button
                onClick={() => setBody(formatBodyJson(body))}
                className="text-[11px] font-medium text-azure-700 hover:underline dark:text-azure-300"
              >
                {t("explorer.sendModal.formatJson")}
              </button>}
            </div>
            <textarea
              id="send-body"
              data-dialog-initial-focus
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={8}
              placeholder={t("explorer.sendModal.bodyPlaceholder")}
              className="bm-field selectable resize-y bg-zinc-50 p-3 font-mono leading-5 dark:bg-zinc-950"
            />
          </div>

          {/* Content type */}
          <div className="flex flex-col gap-1">
            <label htmlFor="send-content-type" className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              {t("explorer.sendModal.contentType")}
            </label>
            <input
              type="text"
              id="send-content-type"
              value={contentType}
              onChange={(e) => setContentType(e.target.value)}
              placeholder={t("explorer.sendModal.contentTypePlaceholder")}
              className="bm-field"
            />
          </div>

          {/* Advanced */}
          <button
            onClick={() => setShowAdvanced((a) => !a)}
            className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-azure-primary flex items-center gap-1"
          >
            <svg
              width={11}
              height={11}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`transition-transform ${showAdvanced ? "rotate-90" : ""}`}
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
            {t("explorer.sendModal.advancedProps")}
          </button>

          {showAdvanced && (
            <div className="space-y-3 pl-3 border-l-2 border-zinc-200 dark:border-zinc-700">
              {[
                { label: t("explorer.sendModal.subject"), value: subject, set: setSubject },
                { label: t("explorer.sendModal.correlationId"), value: correlationId, set: setCorrelationId },
                { label: t("explorer.sendModal.sessionId"), value: sessionId, set: setSessionId },
              ].map(({ label, value, set }) => (
                <div key={label} className="flex flex-col gap-1">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    {label}
                  </label>
                  <input
                    type="text"
                    aria-label={label}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                    className="bm-field"
                  />
                </div>
              ))}

              {/* MessageId with UUID gen */}
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {t("explorer.sendModal.messageId")}
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    aria-label={t("explorer.sendModal.messageId")}
                    value={messageId}
                    onChange={(e) => setMessageId(e.target.value)}
                    className="flex-1 bm-field"
                  />
                  <button
                    onClick={() => setMessageId(crypto.randomUUID())}
                    className="text-[10px] px-2 py-1 rounded border border-zinc-300 dark:border-zinc-600 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 dark:text-zinc-400"
                  >
                    {t("explorer.sendModal.uuid")}
                  </button>
                </div>
              </div>

              {/* Scheduled enqueue time */}
              <div className="flex flex-col gap-1">
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {t("explorer.sendModal.scheduledTime")}
                </label>
                <input
                  type="datetime-local"
                  aria-label={t("explorer.sendModal.scheduledTime")}
                  value={scheduled}
                  onChange={(e) => setScheduled(e.target.value)}
                  className="bm-field"
                />
              </div>

              {/* Application properties */}
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    {t("explorer.sendModal.applicationProps")}
                  </label>
                  <button
                    onClick={addAppProp}
                    className="text-[11px] font-medium text-azure-700 hover:underline dark:text-azure-300"
                  >
                    {t("explorer.sendModal.addProp")}
                  </button>
                </div>
                {appProps.map((row, i) => (
                  <div key={i} className="flex gap-1.5 items-center">
                    <input
                      type="text"
                      value={row.key}
                      onChange={(e) => updateAppProp(i, "key", e.target.value)}
                      placeholder={t("explorer.sendModal.appPropKeyPlaceholder")}
                      className="bm-field flex-1"
                    />
                    <input
                      type="text"
                      value={String(row.value ?? "")}
                      onChange={(e) => updateAppProp(i, "value", e.target.value)}
                      placeholder={t("explorer.sendModal.appPropValuePlaceholder")}
                      className="bm-field flex-1"
                    />
                    <button
                      aria-label={t("investigations.remove") + " " + (row.key || i + 1)}
                      onClick={() => removeAppProp(i)}
                      className="text-zinc-400 hover:text-red-500"
                    >
                      <Icon name="close" size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>

        {/* Persistent feedback slot stays visible without resizing the modal. */}
        <div className="max-h-[35vh] min-h-9 shrink-0 space-y-2 overflow-auto px-5 pb-2 pt-1" aria-live={status?.ok === false ? "assertive" : "polite"}>
          {saveFlash && <div role="status" className="flex items-center gap-1.5 text-xs text-green-700 dark:text-green-400">
            <Icon name="present" size={14} />{t("explorer.sendModal.templates.saved")}
          </div>}
          <WriteConfirmation key={approvalKey} connection={conn} target={entityName.trim()} onChange={setApproved} />
          {status && (
            <div
              role={status.ok ? "status" : "alert"}
              className={[
                "text-xs px-3 py-2 rounded",
                status.ok
                  ? "bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400"
                  : "bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400",
              ].join(" ")}
            >
              {status.text}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bm-dialog-foot">
          <button
            onClick={close}
            className="bm-button"
          >
            {t("explorer.sendModal.close")}
          </button>
          <button
            onClick={() => void handleSend()}
            disabled={sending || !entityName.trim() || !approved || !conn || conn.readOnly}
            className="bm-primary"
          >
            {sending && (
              <span className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
            )}
            {t("explorer.sendModal.send")}
          </button>
        </div>
      </div>
    </div>
  );
}
