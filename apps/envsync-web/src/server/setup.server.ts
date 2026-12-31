import "@tanstack/react-start/server-only";
import { AppError } from "@/lib/app-error";

import { publicConfig } from "./env.server";
import { publicFetch } from "./public-api.server";

export type FirstVisit = { needsToken: boolean };

/** Whether this server has no organization yet. Null once it has one, and always when hosted. */
export async function firstVisit(): Promise<FirstVisit | null> {
  if (publicConfig().hosted) return null;
  const response = await publicFetch("/api/setup/first-visit");
  const body = (await response.json().catch(() => null)) as {
    first_visit?: boolean;
    setup_token_required?: boolean;
    code?: string;
  } | null;
  if (response.status === 409) return null;
  // A server with a setup token keeps even this answer behind it.
  if (response.status === 401 && body?.code === "SETUP_TOKEN_INVALID") return { needsToken: true };
  if (response.ok) return body?.first_visit ? { needsToken: !!body.setup_token_required } : null;
  throw new AppError("EnvSync isn't answering. Try again in a moment.", 503, "API_UNAVAILABLE");
}
