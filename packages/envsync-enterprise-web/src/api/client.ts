import { EnvSyncAPISDK } from "@envsync-cloud/envsync-ts-sdk";
import { resourceProofHeaders, resourceRequestUrl } from "@shell/lib/dpop-session";
import { runtimeConfig } from "@shell/utils/runtime-config";

let apiSdk: EnvSyncAPISDK | null = null;

function readCookie(name: string) {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=").slice(1).join("=")) : null;
}

function isUnsafeMethod(method: string) {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());
}

export function isEnterpriseUiEnabled() {
  // Manage routes live on the core API process under /api/v1/manage/...
  return (
    runtimeConfig.managementEnabled === true || runtimeConfig.edition === "enterprise"
  );
}

export class EnterpriseApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly body: unknown;

  constructor(message: string, status: number, code: string | undefined, body: unknown) {
    super(message);
    this.name = "EnterpriseApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export function enterpriseErrorMessage(error: unknown) {
  if (error instanceof EnterpriseApiError) return error.message;
  if (typeof error === "object" && error !== null) {
    const apiError = error as {
      body?: { error?: string };
      message?: string;
      statusText?: string;
    };
    return String(apiError.body?.error || apiError.message || apiError.statusText || "Enterprise request failed");
  }

  return "Enterprise request failed";
}

export function toEnterpriseApiError(error: unknown): EnterpriseApiError {
  if (error instanceof EnterpriseApiError) return error;
  if (typeof error === "object" && error !== null) {
    const apiError = error as {
      body?: { error?: string; code?: string };
      message?: string;
      status?: number;
      statusText?: string;
    };
    return new EnterpriseApiError(
      String(apiError.body?.error || apiError.message || apiError.statusText || "Enterprise request failed"),
      apiError.status ?? 0,
      apiError.body?.code,
      apiError.body,
    );
  }
  return new EnterpriseApiError("Enterprise request failed", 0, undefined, null);
}

/**
 * Same origin as product API. Manage operations use paths under /api/v1/manage/...
 * (generated into EnvSyncAPISDK).
 */
export function getEnterpriseSDK(): EnvSyncAPISDK {
  if (!apiSdk) {
    const resolveHeaders = async (options: {
      method: string;
      url: string;
      path?: Record<string, unknown>;
    }) => {
      const headers: Record<string, string> = {};
      if (isUnsafeMethod(options.method)) {
        const csrfToken = readCookie("envsync_csrf");
        if (csrfToken) headers["X-CSRF-Token"] = csrfToken;
      }
      const session = await resourceProofHeaders(
        options.method,
        resourceRequestUrl(runtimeConfig.apiBaseUrl, options.url, options.path),
      );
      return { ...headers, ...session };
    };

    apiSdk = new EnvSyncAPISDK({
      BASE: runtimeConfig.apiBaseUrl,
      WITH_CREDENTIALS: true,
      CREDENTIALS: "include",
      HEADERS: resolveHeaders,
    });
  }
  return apiSdk;
}

export function getEnterpriseCmk() {
  const sdk = getEnterpriseSDK();
  if (!sdk.enterpriseCmk) {
    throw new Error("Key management client is not loaded. Hard-refresh the dashboard after the SDK rebuild.");
  }
  return sdk.enterpriseCmk;
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    apiSdk = null;
  });
}
