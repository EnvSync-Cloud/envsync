import { toEnterpriseApiError } from "../api/client";

type StepUpStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** A 403 `{ code: "STEP_UP_REQUIRED", authorize_url }` is the Atrium re-login. */
export function stepUpUrlFromEnterpriseError(error: unknown): string | null {
  const apiError = toEnterpriseApiError(error);
  const body =
    apiError.body && typeof apiError.body === "object"
      ? (apiError.body as { code?: string; authorize_url?: string })
      : undefined;
  const code = apiError.code ?? body?.code;
  if (code !== "STEP_UP_REQUIRED") return null;
  if (typeof body?.authorize_url === "string" && body.authorize_url.length > 0) {
    return body.authorize_url;
  }
  return null;
}

export const EGRESS_PENDING_HOST_KEY = "envsync_egress_pending_host";

function browserStorage(): StepUpStorage | null {
  if (typeof globalThis.sessionStorage === "undefined") return null;
  return globalThis.sessionStorage;
}

export function rememberPendingEgressHost(host: string, storage: StepUpStorage | null = browserStorage()) {
  const trimmed = host.trim();
  if (!storage || !trimmed) return;
  storage.setItem(EGRESS_PENDING_HOST_KEY, trimmed);
}

export function consumePendingEgressHost(storage: StepUpStorage | null = browserStorage()): string | null {
  if (!storage) return null;
  const value = storage.getItem(EGRESS_PENDING_HOST_KEY);
  if (!value) return null;
  storage.removeItem(EGRESS_PENDING_HOST_KEY);
  return value;
}
