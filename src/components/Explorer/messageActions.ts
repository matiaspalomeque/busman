import type { PeekedMessage, SendMessageDraft } from "../../types";
import { REPLAY_RUN_ID_PROPERTY } from "../../utils/messageOperation";
import { bodyString, formatBodyJson, serializeMessage } from "../../utils/messageBody";
import type { useAppStore } from "../../store/appStore";

type Store = ReturnType<typeof useAppStore.getState>;

export function copyMessageId(msg: PeekedMessage): void {
  void navigator.clipboard.writeText(msg.messageId ?? "");
}

export function copySequenceNumber(msg: PeekedMessage): void {
  void navigator.clipboard.writeText(msg.sequenceNumber != null ? String(msg.sequenceNumber) : "");
}

export function copyMessageBody(msg: PeekedMessage): void {
  void navigator.clipboard.writeText(msg.bodyEncoding === "base64" ? bodyString(msg.body) : formatBodyJson(msg.body));
}

export function copyMessageJson(msg: PeekedMessage): void {
  void navigator.clipboard.writeText(serializeMessage(msg));
}

export function openResend(msg: PeekedMessage, store: Store): void {
  const raw = bodyString(msg.body);
  const properties = { ...msg.applicationProperties };
  delete properties[REPLAY_RUN_ID_PROPERTY];
  const draft: SendMessageDraft = {
    bodyEncoding: msg.bodyEncoding,
    body: raw,
    contentType: msg.contentType ?? undefined,
    subject: msg.subject ?? undefined,
    correlationId: msg.correlationId ?? undefined,
    sessionId: msg.sessionId ?? undefined,
    applicationProperties: Object.keys(properties).length ? properties : undefined,
  };
  store.setSendDraft(draft);
  store.setIsSendModalOpen(true);
}

export function openMoveSingle(msg: PeekedMessage, store: Store): void {
  store.setSingleMessageMoveTarget(msg);
  store.setIsMoveModalOpen(true);
}
