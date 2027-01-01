/** Shown for every accepted forgot-password request. It must not say the mailbox exists. */
export const PASSWORD_RESET_SENT =
  "If an account exists for that email, we sent a password reset link.";

const RESET_TOKEN_KEY = "envsync_password_reset_token";

type TokenStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/**
 * `mode=reset` is the landing the branded Atrium `/reset` page opens.
 * A token in the query is remembered so the address bar can drop it.
 * A later load of `?mode=reset` without the token uses that memory.
 */
export function readPasswordReset(search: string, storage: TokenStore | null): {
  active: boolean;
  token: string;
} {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("mode") !== "reset") return { active: false, token: "" };
  const fromUrl = params.get("token")?.trim() ?? "";
  if (fromUrl) {
    try {
      storage?.setItem(RESET_TOKEN_KEY, fromUrl);
    } catch {
      // Private mode can reject the write. The in-memory token still works once.
    }
    return { active: true, token: fromUrl };
  }
  try {
    return { active: true, token: storage?.getItem(RESET_TOKEN_KEY)?.trim() ?? "" };
  } catch {
    return { active: true, token: "" };
  }
}

export function clearPasswordResetToken(storage: TokenStore | null) {
  try {
    storage?.setItem(RESET_TOKEN_KEY, "");
  } catch {
    // Nothing else holds the token once the page drops it.
  }
}

/**
 * Sign-in after a reset must not keep `mode=reset`. A refresh of that URL
 * opens the reset card again, with an empty token once the link is forgotten.
 */
export function signInHrefAfterReset(href: string): string {
  const url = new URL(href);
  if (url.searchParams.get("mode") === "reset") url.searchParams.delete("mode");
  url.searchParams.delete("token");
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ""}${url.hash}`;
}

/** URL the branded reset page should open. `supportUrl` is the landing `/auth` path, with no query. */
export function resetLandingUrl(supportUrl: string, token: string): string {
  const url = new URL(supportUrl);
  url.searchParams.set("mode", "reset");
  url.searchParams.set("token", token);
  return url.toString();
}
