/**
 * These 401s mean the credential itself is done.
 * A proof that does not match the URL, was replayed, or has not been signed yet
 * is a failed call. It must not delete the session cookie.
 */
const ENDED = new Set([
  "AUTH_MISSING",
  "AUTH_INVALID",
  "AUTH_RELOGIN_REQUIRED",
  "DPOP_REVOKED",
  "DPOP_KEY_MISMATCH",
]);

export function sessionEnded(code: string): boolean {
  return ENDED.has(code);
}

/** The browser still has to sign this call. The session cookie stays until the retry finishes. */
export function proofChallenge(code: string): boolean {
  return code === "DPOP_CHALLENGE";
}
