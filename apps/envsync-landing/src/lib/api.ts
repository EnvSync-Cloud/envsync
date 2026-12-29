import { EnvSyncAPISDK } from "@envsync-cloud/envsync-ts-sdk";

import { runtimeConfig } from "@/lib/runtime-config";

export const api = new EnvSyncAPISDK({ BASE: runtimeConfig.apiBaseUrl });

/** API errors carry a readable reason in the body; anything else gets a plain retry line. */
export function errorMessage(error: unknown): string {
  // `fetch` rejects with a TypeError when no answer came back, in words meant for developers.
  if (error instanceof TypeError) {
    return "We couldn’t reach EnvSync. Check your connection and try again.";
  }
  if (typeof error === "object" && error && "body" in error) {
    const body = (error as { body?: { error?: string } }).body;
    if (body?.error) return body.error;
  }
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

/** Analytics only gets a code or a status, never the message, which can hold what was typed. */
export function failureReason(error: unknown): string {
  if (typeof error === "object" && error) {
    const code = (error as { body?: { code?: unknown } }).body?.code;
    if (typeof code === "string" && /^[a-z0-9_]{1,64}$/i.test(code)) return code;
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return `http_${status}`;
  }
  return "request_failed";
}
