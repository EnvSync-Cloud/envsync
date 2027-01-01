export type CallbackPlan =
  | { type: "reject_query" }
  | { type: "cancelled"; message: string }
  | { type: "company"; message: string }
  | { type: "step_up"; code: string; state: string }
  | { type: "pkce"; code: string; codeVerifier: string; redirectUri: string; state: string }
  | { type: "session"; code: string; state: string };

const CANCELLED = "Sign-in was cancelled or the link expired. You can try again.";
const COMPANY = "Your company's sign-in page didn't let you in. Try again.";
const STOPPED = "It was stopped before the end. You can try again.";

function paramsOf(value: string, mark: string): URLSearchParams {
  const raw = value.startsWith(mark) ? value.slice(1) : value;
  return new URLSearchParams(raw);
}

/**
 * What `/auth/callback` should do with the address the browser actually has.
 * The code is only accepted from the fragment. A query credential is refused.
 */
export function planAuthCallback(search: string, hash: string): CallbackPlan {
  const query = paramsOf(search, "?");
  const fragment = paramsOf(hash, "#");
  if (query.get("code") || query.get("access_token") || query.get("refresh_token")) {
    return { type: "reject_query" };
  }
  const error = query.get("error") || fragment.get("error") || "";
  if (error === "company") return { type: "company", message: COMPANY };
  const code = fragment.get("code") ?? "";
  if (!code) {
    if (error) return { type: "cancelled", message: CANCELLED };
    return { type: "cancelled", message: STOPPED };
  }
  const state = fragment.get("state") ?? "";
  if (state.startsWith("su_")) return { type: "step_up", code, state };
  const codeVerifier = fragment.get("code_verifier") ?? "";
  if (!codeVerifier) return { type: "session", code, state };
  return {
    type: "pkce",
    code,
    codeVerifier,
    redirectUri: fragment.get("redirect_uri") ?? "",
    state,
  };
}

/**
 * Landing PKCE uses redirect `/auth`. The app callback URL is `/auth/callback`
 * and does not carry a landing state cookie. An unparseable redirect fails closed.
 */
export function pkceStateRequired(redirectUri: string): boolean {
  try {
    return new URL(redirectUri).pathname === "/auth";
  } catch {
    return true;
  }
}

/** Hosted sign-in with no organization goes back to the landing card. Self-host stays on the error. */
export function organizationContinueUrl(landingPageUrl: string | undefined): string {
  const landing = landingPageUrl?.trim().replace(/\/$/, "") ?? "";
  if (!landing) return "";
  return `${landing}/auth`;
}
