import { EnvSyncAPISDK } from "@envsync-cloud/envsync-ts-sdk";
import {
  deleteDeviceKey,
  ensureAccessToken,
  readCsrfToken,
  rememberLoginState,
  resourceProofHeaders,
  resourceRequestUrl,
} from "@/lib/dpop-session";
import { firstVisitGate } from "@/lib/first-visit-gate";
import {
  isPublicAuthPath,
  isSafeHttpRedirectUrl,
  isSelfhostedDeployment,
  landingAuthUrl,
  shouldRedirectUnauthenticated,
} from "@/lib/login-auth";
import { env, type Function } from "@/utils/env";
import { runtimeConfig } from "@/utils/runtime-config";

export { isPublicAuthPath };

let loginRedirectInFlight = false;

function isUnsafeMethod(method: string) {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

const RELOGIN_CODES = ["AUTH_MISSING", "AUTH_INVALID", "AUTH_RELOGIN_REQUIRED"];

function isReloginCode(code: unknown) {
  const value = String(code ?? "");
  return value.startsWith("DPOP_") || RELOGIN_CODES.includes(value);
}

export function isReloginError(error: unknown) {
  if (error instanceof ApiRequestError) {
    return error.status === 401 && isReloginCode(error.code);
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status: unknown }).status === 401 &&
    "body" in error
  ) {
    const body = (error as { body: unknown }).body;
    if (typeof body === "object" && body !== null && "code" in body) {
      return isReloginCode((body as { code: unknown }).code);
    }
  }

  return false;
}

function readErrorCode(error: unknown) {
  if (error instanceof ApiRequestError) return String(error.code ?? "");
  if (typeof error === "object" && error !== null && "body" in error) {
    const body = (error as { body: unknown }).body;
    if (typeof body === "object" && body !== null && "code" in body) {
      return String((body as { code: unknown }).code ?? "");
    }
  }
  return "";
}

async function selfhostedFirstVisitTarget(): Promise<string | null> {
  try {
    const base = runtimeConfig.apiBaseUrl.replace(/\/$/, "");
    const response = await fetch(`${base}/api/setup/first-visit`);
    const body = (await response.json().catch(() => null)) as {
      first_visit?: boolean;
      code?: string;
    } | null;
    const gate = firstVisitGate({
      status: response.status,
      code: body?.code ?? null,
      firstVisit: body?.first_visit,
    });
    return gate === "setup" ? "/setup" : null;
  } catch {
    return null;
  }
}

async function selfhostedOidcLoginUrl(): Promise<string | null> {
  try {
    const response = await getSDK().access.createWebLogin();
    const url = (response as { loginUrl?: string }).loginUrl;
    return url && isSafeHttpRedirectUrl(url) ? url : null;
  } catch {
    return null;
  }
}

/**
 * Hosted: send the browser to the landing auth card.
 * Self-hosted: navigate to the operator's OIDC authorize URL (or `/setup` on first visit).
 * Never render a dashboard-local login page — that route is deleted.
 */
async function navigateToAuthEntry(): Promise<void> {
  if (!isSelfhostedDeployment()) {
    window.location.href = landingAuthUrl();
    return;
  }
  const setupTarget = await selfhostedFirstVisitTarget();
  if (setupTarget) {
    window.location.href = setupTarget;
    return;
  }
  const oidcUrl = await selfhostedOidcLoginUrl();
  if (oidcUrl) {
    rememberLoginState(oidcUrl);
    window.location.href = oidcUrl;
    return;
  }
  // Fall back to `/setup` so the operator has a path to recover.
  window.location.href = "/setup";
}

export async function redirectToLogin(
  error?: unknown,
  options: { force?: boolean } = {},
) {
  if (typeof window === "undefined") return;
  const errorCode = readErrorCode(error);

  if (options.force) {
    if (errorCode === "DPOP_REVOKED") {
      await deleteDeviceKey().catch(() => undefined);
    }
    if (loginRedirectInFlight) return;
    loginRedirectInFlight = true;
    await navigateToAuthEntry();
    return;
  }

  if (isPublicAuthPath(window.location.pathname)) return;

  let accessToken: string | null = null;
  if (errorCode === "DPOP_REVOKED") {
    await deleteDeviceKey().catch(() => undefined);
  } else {
    accessToken = await ensureAccessToken();
  }

  if (!shouldRedirectUnauthenticated(window.location.pathname, { accessToken, errorCode })) {
    return;
  }
  if (loginRedirectInFlight) return;
  loginRedirectInFlight = true;
  await navigateToAuthEntry();
}

/**
 * User-initiated navigation to the sign-in entry point. Bypasses the public-path
 * guard so Sign-in buttons on /setup, /auth/callback, and /onboard/complete
 * still send the browser to the landing card (or operator IdP on self-host).
 */
export async function goToLogin() {
  return redirectToLogin(undefined, { force: true });
}

export async function logoutWebSession() {
  const url = `${runtimeConfig.apiBaseUrl}/api/access/web/logout`;
  const headers: Record<string, string> = {
    ...(await resourceProofHeaders("POST", url)),
  };
  const csrfToken = readCsrfToken();
  if (csrfToken) headers["X-CSRF-Token"] = csrfToken;

  try {
    const response = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.logoutUrl) {
      throw new Error("Failed to prepare logout");
    }
    await deleteDeviceKey();
    window.location.href = data.logoutUrl;
  } catch (error) {
    await deleteDeviceKey().catch(() => undefined);
    throw error;
  }
}

/**
 *
 * Creates an instance of the EnvSync API SDK.
 * DPoP sessions keep the access token in page memory and send Authorization: DPoP.
 * The refresh token stays in an HttpOnly cookie. SAML sessions still use that cookie.
 */
export const getSDK = () => {
  const resolveHeaders = async (options: {
    method: string;
    url: string;
    path?: Record<string, unknown>;
  }) => {
    const headers: Record<string, string> = {};
    if (isUnsafeMethod(options.method)) {
      const csrfToken = readCsrfToken();
      if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
    }
    const session = await resourceProofHeaders(
      options.method,
      resourceRequestUrl(env.VITE_API_BASE_URL, options.url, options.path),
    );
    return { ...headers, ...session };
  };

  return new EnvSyncAPISDK({
    BASE: env.VITE_API_BASE_URL,
    WITH_CREDENTIALS: true,
    CREDENTIALS: "include",
    HEADERS: resolveHeaders,
  });
};

export const sdk = getSDK();

export class ApiRequestError extends Error {
  status: number;
  code?: string;
  body?: unknown;

  constructor(message: string, status: number, code?: string, body?: unknown) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

/** Same credentials as apiRequest, without reading the body. Streams use this. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method || "GET";
  const headers = new Headers(init.headers || {});

  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }

  if (isUnsafeMethod(method)) {
    const csrfToken = readCsrfToken();
    if (csrfToken) {
      headers.set("X-CSRF-Token", csrfToken);
    }
  }

  const session = await resourceProofHeaders(
    method,
    `${runtimeConfig.apiBaseUrl}${path}`,
  );
  for (const [key, value] of Object.entries(session)) {
    headers.set(key, value);
  }

  return fetch(`${runtimeConfig.apiBaseUrl}${path}`, {
    ...init,
    method,
    credentials: "include",
    headers,
  });
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await apiFetch(path, init);

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    const err = new ApiRequestError(
      String(
        (body as { error?: string } | null)?.error ||
          response.statusText ||
          "Request failed",
      ),
      response.status,
      String((body as { code?: string } | null)?.code || ""),
      body,
    );

    throw err;
  }

  return body as T;
}

export interface MutationOptions<TData = unknown, TVariables = unknown> {
  before?: Function<TVariables>;
  onSuccess?: Function<{ data: TData; variables?: TVariables }>;
  onError?: Function<{ error: Error; variables?: TVariables }>;
}
