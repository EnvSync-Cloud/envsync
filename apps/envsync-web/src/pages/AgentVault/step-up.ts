/**
 * Browser step-up helpers. This module stays free of the API client so the
 * DPoP session layer can import it without a cycle.
 *
 * A 403 `{ code: "STEP_UP_REQUIRED", authorize_url }` is the Atrium re-login.
 * After the callback, EnvSync records elevation for 5 minutes.
 */

export const STEP_UP_STATE_KEY = "envsync_step_up_state";
export const STEP_UP_DONE_KEY = "envsync_step_up_done";
export const STEP_UP_RETURN_PATH = "/org/agent-access";

const STEP_UP_STATE_PATTERN = /^su_[A-Za-z0-9_-]{20,}$/;

export type StepUpStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

type StepUpErrorBody = {
  code?: string;
  authorize_url?: string;
};

export function stepUpUrlFromError(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { status?: unknown; body?: StepUpErrorBody };
  if (candidate.status !== 403) return null;
  const body = candidate.body;
  if (body?.code === "STEP_UP_REQUIRED" && typeof body.authorize_url === "string") {
    return body.authorize_url;
  }
  return null;
}

export function isStepUpCallbackState(state: string | null | undefined): boolean {
  return typeof state === "string" && STEP_UP_STATE_PATTERN.test(state);
}

/** Reject a step-up link that Atrium would refuse or that is not our transaction. */
export function planStepUpNavigation(authorizeUrl: string): { href: string; state: string } {
  let url: URL;
  try {
    url = new URL(authorizeUrl);
  } catch {
    throw new Error("Step-up link is not a valid URL.");
  }
  const clientId = url.searchParams.get("client_id");
  const responseType = url.searchParams.get("response_type");
  const redirectUri = url.searchParams.get("redirect_uri");
  const state = url.searchParams.get("state") ?? "";
  const scope = url.searchParams.get("scope") ?? "";
  const scopes = scope.split(/[\s+]+/).filter((part) => part !== "");
  if (!clientId || responseType !== "code" || !redirectUri || !isStepUpCallbackState(state) || !scopes.includes("step_up")) {
    throw new Error("Step-up link is missing OAuth parameters.");
  }
  return { href: authorizeUrl, state };
}

export function safeBrowserReturnPath(value: unknown): string {
  if (typeof value !== "string") return STEP_UP_RETURN_PATH;
  const text = value.trim();
  if (!text || text.length > 200) return STEP_UP_RETURN_PATH;
  if (!text.startsWith("/") || text.startsWith("//")) return STEP_UP_RETURN_PATH;
  if (text.includes("\\") || text.includes("://")) return STEP_UP_RETURN_PATH;
  if (/[\u0000-\u001f]/.test(text)) return STEP_UP_RETURN_PATH;
  return text;
}

export function rememberStepUpState(state: string, storage: StepUpStorage = browserStorage()) {
  storage.setItem(STEP_UP_STATE_KEY, state);
}

/** Validate the API URL, remember its state, then open that exact URL. */
export function openStepUpAuthorizeUrl(input: {
  authorizeUrl: string;
  assign?: (url: string) => void;
  storage?: StepUpStorage;
}) {
  const plan = planStepUpNavigation(input.authorizeUrl);
  const storage = input.storage ?? browserStorage();
  rememberStepUpState(plan.state, storage);
  const assign = input.assign ?? ((url: string) => window.location.assign(url));
  assign(input.authorizeUrl);
}

export function markStepUpCompleted(storage: StepUpStorage = browserStorage()) {
  storage.setItem(STEP_UP_DONE_KEY, "1");
}

/** One-shot flag so Agent Access can tell the user the elevation is live. */
export function consumeStepUpCompleted(storage: StepUpStorage = browserStorage()): boolean {
  const value = storage.getItem(STEP_UP_DONE_KEY);
  if (!value) return false;
  storage.removeItem(STEP_UP_DONE_KEY);
  return true;
}

export function memoryStepUpStorage(): StepUpStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function browserStorage(): StepUpStorage {
  return sessionStorage;
}
