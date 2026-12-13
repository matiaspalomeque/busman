import { base64ByteLength } from "./base64";

export const MAX_SESSION_STATE_BYTES = (32 * 1024 * 1024 * 3) / 4 - 64 * 1024;
export const MAX_SESSION_STATE_BASE64_BYTES = Math.ceil(MAX_SESSION_STATE_BYTES / 3) * 4;

export function sessionStateBase64ByteLength(value: string): number | null {
  return base64ByteLength(value, MAX_SESSION_STATE_BYTES);
}
