import "@tanstack/react-start/server-only";
import { AppError } from "@/lib/app-error";

import { type Failure, reasonFrom } from "./api.server";
import { serverEnv } from "./env.server";
import { visitorHeaders } from "./session.server";

type PublicRequest = { method?: string; body?: unknown; headers?: HeadersInit };

/** One request to the API for someone who isn't signed in yet. */
export async function publicFetch(path: string, init: PublicRequest = {}) {
  const headers = new Headers({ ...visitorHeaders(), ...Object.fromEntries(new Headers(init.headers)) });
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  return fetch(`${serverEnv().apiInternalUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

export async function publicFailure(response: Response) {
  const body = (await response.json().catch(() => null)) as Failure | null;
  return new AppError(reasonFrom(body), response.status, typeof body?.code === "string" ? body.code : "");
}
