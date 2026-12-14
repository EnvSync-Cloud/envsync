import { ApiRequestError } from "@/api/base";

/**
 * 403 {code: "STEP_UP_REQUIRED", authorize_url} — the Atrium re-login is the
 * only path to elevation; there is no local grant.
 */
export function stepUpUrlFromError(error: unknown): string | null {
  if (error instanceof ApiRequestError && error.status === 403) {
    const body = error.body as { code?: string; authorize_url?: string } | undefined;
    if (body?.code === "STEP_UP_REQUIRED" && typeof body.authorize_url === "string") {
      return body.authorize_url;
    }
  }
  return null;
}
