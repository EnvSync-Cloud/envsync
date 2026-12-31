import "@tanstack/react-start/server-only";
import {
  BaseHttpRequest,
  CancelablePromise,
  EnvSyncAPISDK,
} from "@envsync-cloud/envsync-ts-sdk";

import { AppError } from "@/lib/app-error";

import { cookieHeader } from "./cookies.server";
import { fetchWithBrowserProof } from "./dpop-attempt.server";
import { serverEnv } from "./env.server";
import { forgetAfter } from "./remembered.server";
import {
  closeSession,
  currentSession,
  keepCookies,
  readHostToken,
  SessionEnded,
  sessionId,
  visitorHeaders,
} from "./session.server";

type RequestOptions = Parameters<BaseHttpRequest["request"]>[0];

const ENDED = /^(DPOP_|AUTH_MISSING$|AUTH_INVALID$|AUTH_RELOGIN_REQUIRED$)/;
/** The API couldn't check the request. The session itself is fine. */
const UNCHECKED = "DPOP_REPLAY_UNAVAILABLE";

/** One request to the API as the signed-in person. The only place the app makes one. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const id = sessionId();
  const session = id ? await currentSession(id) : null;
  if (!id || !session) {
    await closeSession(id);
    throw new SessionEnded();
  }
  const { apiUrl, apiInternalUrl } = serverEnv();
  const method = init.method ?? "GET";
  const headers = new Headers({ ...visitorHeaders(), Cookie: cookieHeader(session.jar) });
  for (const [name, value] of new Headers(init.headers)) headers.set(name, value);
  const accessToken = readHostToken("access_token") || session.accessToken;
  if (accessToken) {
    headers.set("Authorization", `DPoP ${accessToken}`);
  } else if (session.jar.envsync_csrf) {
    headers.set("X-CSRF-Token", decodeURIComponent(session.jar.envsync_csrf));
  }
  const response = accessToken
    ? await fetchWithBrowserProof(`${apiInternalUrl}${path}`, {
        ...init,
        method,
        headers,
        accessToken,
        htu: `${apiUrl}${path.split("?")[0]}`,
      })
    : await fetch(`${apiInternalUrl}${path}`, { ...init, method, headers });
  forgetAfter(id, method, path);
  if (response.status !== 401) await keepCookies(id, response.headers.getSetCookie());
  return response;
}

export type Failure = { error?: unknown; message?: unknown; code?: unknown };

/** The API's own words. A refused field arrives as a list of issues instead of a sentence. */
export function reasonFrom(body: Failure | null) {
  const { error, message } = body ?? {};
  if (typeof error === "string" && error) return error;
  if (typeof message === "string" && message) return message;
  const issues = (error as { issues?: { path?: unknown[]; message?: string }[] } | null)?.issues;
  const [first] = Array.isArray(issues) ? issues : [];
  if (first?.message) return [first.path?.join("."), first.message].filter(Boolean).join(": ");
  return "Something went wrong. Try again.";
}

async function failure(response: Response) {
  const body = (await response.json().catch(() => null)) as Failure | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (response.status === 401 && ENDED.test(code) && code !== UNCHECKED) {
    await closeSession();
    return new SessionEnded();
  }
  return new AppError(reasonFrom(body), response.status, code);
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw await failure(response);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function pathOf({ url, path = {}, query = {} }: RequestOptions) {
  const filled = url.replace(/{(.*?)}/g, (_, name: string) =>
    encodeURIComponent(String(path[name])),
  );
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    for (const item of [value].flat()) {
      if (item !== undefined && item !== null) search.append(name, String(item));
    }
  }
  return search.size ? `${filled}?${search}` : filled;
}

function bodyOf({ body, formData, mediaType }: RequestOptions): RequestInit {
  if (formData) {
    const form = new FormData();
    for (const [name, value] of Object.entries(formData)) {
      if (value !== undefined && value !== null) form.append(name, value);
    }
    return { body: form };
  }
  if (body === undefined) return {};
  return {
    headers: { "Content-Type": mediaType ?? "application/json" },
    body: JSON.stringify(body),
  };
}

/** Sends the generated client's requests through `apiFetch`. */
class SessionRequest extends BaseHttpRequest {
  request<T>(options: RequestOptions): CancelablePromise<T> {
    return new CancelablePromise<T>((resolve, reject) => {
      const { headers, ...init } = bodyOf(options);
      apiJson<T>(pathOf(options), {
        ...init,
        method: options.method,
        headers: { ...headers, ...options.headers } as Record<string, string>,
      }).then(resolve, reject);
    });
  }
}

export const api = new EnvSyncAPISDK({}, SessionRequest);
