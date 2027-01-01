import "@tanstack/react-start/server-only";

const DEV_SECRET = "envsync-development-session-secret";

function required(name: string, fallback?: string) {
  const value = process.env[name] || fallback;
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const trimSlash = (url: string) => url.replace(/\/+$/, "");

/** Read on each call, because the image is built once and configured when it starts. */
export function serverEnv() {
  const production = process.env.NODE_ENV === "production";
  const apiUrl = trimSlash(required("API_URL", process.env.VITE_API_BASE_URL));
  const secret = required("WEB_SESSION_SECRET", production ? undefined : DEV_SECRET);
  if (production && secret.length < 32) {
    throw new Error("WEB_SESSION_SECRET must be at least 32 characters");
  }
  return {
    /** The address the API knows itself by. Proofs are signed for this one. */
    apiUrl,
    /** Where requests go. A private network address skips the public proxy. */
    apiInternalUrl: trimSlash(process.env.API_INTERNAL_URL || apiUrl),
    /** The sign-in service, as named in the tokens it issues. */
    authUrl: trimSlash(required("ATRIUM_ISSUER", process.env.ATRIUM_PUBLIC_URL)),
    appUrl: trimSlash(required("DASHBOARD_URL")),
    /** Set on Bun, where sessions live in Redis. Workers leave this empty and use the session Durable Object. */
    redisUrl: process.env.REDIS_URL || "",
    secret,
  };
}

function readEnv(env: Record<string, string | undefined>, ...names: string[]) {
  return names.map((name) => env[name]).find(Boolean);
}

const optional = (...names: string[]) => readEnv(process.env, ...names);

/**
 * PostHog and browser OpenTelemetry in the shape the page receives.
 * The document policy reads this same object, so a host the browser calls is the host CSP allows.
 */
export function browserTelemetry(env: Record<string, string | undefined> = process.env) {
  const url = readEnv(env, "HYPERDX_URL", "VITE_HYPERDX_URL", "OTEL_ENDPOINT", "VITE_OTEL_ENDPOINT");
  return {
    posthog: {
      key: readEnv(env, "POSTHOG_KEY", "VITE_POSTHOG_KEY", "VITE_POSTHOG_PROJECT_TOKEN") ?? "",
      host: readEnv(env, "POSTHOG_HOST", "VITE_POSTHOG_HOST") ?? "https://t.envsync.cloud/ph",
      disabled: readEnv(env, "POSTHOG_DISABLED", "VITE_POSTHOG_DISABLED") === "true",
    },
    telemetry: {
      url: url ?? "",
      // An ingest key, which HyperDX expects in the page.
      key: readEnv(env, "HYPERDX_API_KEY", "VITE_HYPERDX_API_KEY") ?? "",
      disabled: !url || readEnv(env, "HYPERDX_DISABLED", "VITE_HYPERDX_DISABLED", "VITE_OTEL_SDK_DISABLED") === "true",
    },
  };
}

/** Settings the browser may know. Everything here ends up in the page, so no secrets. */
export function publicConfig() {
  const mode = optional("ENVSYNC_DEPLOYMENT_MODE", "VITE_ENVSYNC_DEPLOYMENT_MODE");
  const { posthog, telemetry } = browserTelemetry();
  return {
    hosted: mode === "hosted",
    apiUrl: serverEnv().apiUrl,
    release: optional("RELEASE_VERSION") ?? "unknown",
    posthog,
    telemetry,
  };
}

export type PublicConfig = ReturnType<typeof publicConfig>;
