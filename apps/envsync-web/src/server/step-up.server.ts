import "@tanstack/react-start/server-only";
import { AppError } from "@/lib/app-error";

import { apiJson } from "./api.server";
import { currentSession, sessionId, tokenProof } from "./session.server";

export const isStepUpState = (state: string) => state.startsWith("su_");

/** A path inside the dashboard, or its front page. */
export const safePath = (path: string) => (/^\/(?![/\\])[^\\\p{Cc}]{0,199}$/u.test(path) ? path : "/projects");

/** Records the extra five minutes of access, and returns the page the person came from. */
export async function finishStepUp(code: string, state: string) {
  const id = sessionId();
  const session = id ? await currentSession(id) : null;
  if (!session?.key) throw new AppError("Sign in again, then retry this step.", 401);
  // The generated client leaves out both paths, so these two calls are written by hand.
  const { return_path } = await apiJson<{ return_path: string }>("/api/machine_vault/step-up/exchange", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, state, dpop_proof: tokenProof(session.key) }),
  });
  return safePath(return_path);
}

/** The sign-in page to confirm on, which leads back to `path`. */
export async function startStepUp(path: string) {
  const { authorize_url } = await apiJson<{ authorize_url: string }>("/api/machine_vault/step-up", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ return_path: safePath(path) }),
  });
  return authorize_url;
}
