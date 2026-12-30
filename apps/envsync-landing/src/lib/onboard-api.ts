import { runtimeConfig } from "@/lib/runtime-config";

const NONCE_HEADER = "X-EnvSync-Onboard-Nonce";

type OnboardAccount = "new" | "existing";

async function onboardFetch<T>(
  path: string,
  init: RequestInit & { nonce?: string } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  if (init.nonce) {
    headers.set(NONCE_HEADER, init.nonce);
  }
  const response = await fetch(`${runtimeConfig.apiBaseUrl}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });
  const body = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    const error = new Error(body.error || "Request failed") as Error & {
      code?: string;
      status: number;
    };
    error.code = body.code;
    error.status = response.status;
    throw error;
  }
  return body;
}

export function createOnboardSession(input: { email?: string; device_label?: string } = {}) {
  return onboardFetch<{ session_id: string; user_code: string; browser_url: string; expires_in: number }>(
    `/api/onboard/sessions`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function bindOnboardBrowser(sessionId: string) {
  return onboardFetch<{ status: string; browser_nonce?: string; user_code: string }>(
    `/api/onboard/sessions/${encodeURIComponent(sessionId)}/bind-browser`,
    { method: "POST" },
  );
}

export function submitOnboardEmail(sessionId: string, nonce: string, email: string) {
  return onboardFetch<{ message: string }>(
    `/api/onboard/sessions/${encodeURIComponent(sessionId)}/email`,
    { method: "POST", nonce, body: JSON.stringify({ email }) },
  );
}

export function verifyOnboardOtp(sessionId: string, nonce: string, code: string) {
  return onboardFetch<{
    status: string;
    account: OnboardAccount;
    user_code: string;
    complete_url: string | null;
  }>(`/api/onboard/sessions/${encodeURIComponent(sessionId)}/otp/verify`, {
    method: "POST",
    nonce,
    body: JSON.stringify({ code }),
  });
}

export function createOnboardOrg(
  sessionId: string,
  nonce: string,
  input: { name: string; full_name: string; size?: string; website?: string },
) {
  return onboardFetch<{
    status: string;
    org_name: string;
    complete_url: string;
    generated_certificate_bundle: {
      root_ca_pem: string;
      member_cert_pem: string;
    } | null;
  }>(`/api/onboard/sessions/${encodeURIComponent(sessionId)}/org`, {
    method: "POST",
    nonce,
    body: JSON.stringify(input),
  });
}
