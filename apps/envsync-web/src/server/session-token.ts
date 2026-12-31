/** A token this close to its end may run out before the API reads it. */
const TOKEN_MARGIN_MS = 30_000;

export function tokenExpiresAt(token: string): number {
  try {
    const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      exp?: unknown;
    };
    return typeof claims.exp === "number" ? claims.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export function tokenStillGood(token: string, now = Date.now()): boolean {
  return Boolean(token) && tokenExpiresAt(token) > now + TOKEN_MARGIN_MS;
}

/**
 * Host cookie, then a token this process stored, then the API's own cookie.
 * Company sign-in never copies that cookie into `accessToken`.
 */
export function sessionAccessToken(
  session: { accessToken?: string; jar: { access_token?: string } },
  hostAccess = "",
): string {
  return hostAccess || session.accessToken || session.jar.access_token || "";
}
