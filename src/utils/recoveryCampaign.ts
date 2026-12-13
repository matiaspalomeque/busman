import type { PeekedMessage, RecoveryScope } from "../types";
import { isStandardDlqMessage } from "./messageOperation";
import { compareSequenceNumbers, isCanonicalSequenceNumber } from "./sequenceNumber";

export const MAX_RECOVERY_MESSAGES = 5000;
export const MAX_RECOVERY_RATE = 100;

export type RecoveryParams = RecoveryScope & {
  connectionId: string;
  mode: "dlq";
  queueName?: string;
  destQueue?: string;
  topicName?: string;
  subscriptionName?: string;
  destTopic?: string;
  targets: { sequenceNumber: string; messageId?: string; sessionId?: string; state?: string }[];
};

export type RecoveryCandidate = PeekedMessage & { sequenceNumber: string };

export function isRecoveryCandidate(message: PeekedMessage): message is RecoveryCandidate {
  return isStandardDlqMessage(message) && isCanonicalSequenceNumber(message.sequenceNumber);
}

export function recoveryCandidates(messages: PeekedMessage[]) {
  const candidates = messages.filter(isRecoveryCandidate);
  return [...new Map(candidates.map((message) => [message.sequenceNumber, message])).values()]
    .sort((a, b) => compareSequenceNumbers(a.sequenceNumber, b.sequenceNumber));
}
