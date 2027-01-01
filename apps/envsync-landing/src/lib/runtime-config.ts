import { type } from "arktype";

import { firstPartyOtelUrl } from "./first-party-otel";

const runtimeConfigSchema = type({
  apiBaseUrl: "string.url",
  appBaseUrl: "string.url",
  authBaseUrl: "string.url",
  webClientId: "string > 0",
  apiDocsUrl: "string.url",
  docsUrl: "string.url",
  contactHref: /^mailto:[^\s]+$/,
  "otelEndpoint?": "string.url",
  "hyperdxApiKey?": "string > 0",
  "hyperdxUrl?": "string.url",
  "hyperdxDisabled?": "boolean",
  "hyperdxAdvancedNetworkCapture?": "boolean",
  "posthogKey?": "string > 0",
  "posthogHost?": "string.url",
  "posthogDisabled?": "boolean",
  "releaseVersion?": "string > 0",
});

type RuntimeConfig = typeof runtimeConfigSchema.infer;

declare global {
  interface Window {
    __ENVSYNC_RUNTIME_CONFIG__?: unknown;
  }
}

const defaultApiBaseUrl = import.meta.env.VITE_API_BASE_URL || "http://localhost:4000";
const defaultDocsUrl = import.meta.env.VITE_DOCS_URL || "https://docs.envsync.cloud";
const defaultApiDocsUrl =
  import.meta.env.VITE_API_DOCS_URL || `${defaultDocsUrl.replace(/\/$/, "")}/api`;
const defaultContactHref = import.meta.env.VITE_CONTACT_HREF || "mailto:team@envsync.cloud";

function inferFallbackRuntimeConfig(): RuntimeConfig {
  if (typeof window === "undefined") {
    return {
      apiBaseUrl: defaultApiBaseUrl,
      appBaseUrl: "http://app.localhost:8001",
      authBaseUrl: "http://auth.localhost:8080",
      webClientId: "envsync-web",
      apiDocsUrl: defaultApiDocsUrl,
      docsUrl: defaultDocsUrl,
      contactHref: defaultContactHref,
      otelEndpoint: "http://localhost:14318",
      hyperdxApiKey: import.meta.env.VITE_HYPERDX_API_KEY || undefined,
      hyperdxUrl: import.meta.env.VITE_HYPERDX_URL || undefined,
      hyperdxDisabled: import.meta.env.VITE_HYPERDX_DISABLED === "true",
      hyperdxAdvancedNetworkCapture: false,
      posthogKey: import.meta.env.VITE_POSTHOG_KEY || undefined,
      posthogHost: import.meta.env.VITE_POSTHOG_HOST || undefined,
      posthogDisabled: import.meta.env.VITE_POSTHOG_DISABLED === "true",
    };
  }

  const { protocol, hostname, port, origin } = window.location;
  const host = port ? `${hostname}:${port}` : hostname;
  const rootHost = host.startsWith("app.")
    ? host.slice(4)
    : host.startsWith("api.")
      ? host.slice(4)
      : host.startsWith("auth.")
        ? host.slice(5)
        : host.startsWith("obs.")
          ? host.slice(4)
          : host;

  const apiBaseUrl = `${protocol}//api.${rootHost}`;
  return {
    apiBaseUrl,
    appBaseUrl: host.startsWith("app.") ? origin : `${protocol}//app.${rootHost}`,
    authBaseUrl: `${protocol}//auth.${rootHost}`,
    webClientId: "envsync-web",
    apiDocsUrl: defaultApiDocsUrl,
    docsUrl: defaultDocsUrl,
    contactHref: defaultContactHref,
    otelEndpoint:
      firstPartyOtelUrl(import.meta.env.VITE_OTEL_ENDPOINT) || `${protocol}//t.${rootHost}/obs`,
    hyperdxApiKey: import.meta.env.VITE_HYPERDX_API_KEY || undefined,
    hyperdxUrl:
      firstPartyOtelUrl(import.meta.env.VITE_HYPERDX_URL) || `${protocol}//t.${rootHost}/obs`,
    hyperdxDisabled: import.meta.env.VITE_HYPERDX_DISABLED === "true",
    hyperdxAdvancedNetworkCapture: false,
    posthogKey: import.meta.env.VITE_POSTHOG_KEY || undefined,
    posthogHost: import.meta.env.VITE_POSTHOG_HOST || `${protocol}//t.${rootHost}/ph`,
    posthogDisabled: import.meta.env.VITE_POSTHOG_DISABLED === "true",
  };
}

function isLocalDevHost(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "lvh.me" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".lvh.me") ||
    hostname.endsWith(".local")
  );
}

function isLocalDevUrl(url: string): boolean {
  try {
    return isLocalDevHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function readRuntimeConfig(): RuntimeConfig {
  // Prerendering has no page, so there is nothing to read or to warn about.
  if (typeof window === "undefined") return inferFallbackRuntimeConfig();

  const parsed = runtimeConfigSchema(window.__ENVSYNC_RUNTIME_CONFIG__);
  if (parsed instanceof type.errors) {
    console.warn("Runtime config validation failed, using defaults:", parsed.summary);
    return inferFallbackRuntimeConfig();
  }
  if (!isLocalDevHost(window.location.hostname) && isLocalDevUrl(parsed.apiBaseUrl)) {
    return inferFallbackRuntimeConfig();
  }
  return {
    ...parsed,
    otelEndpoint: firstPartyOtelUrl(parsed.otelEndpoint) ?? parsed.otelEndpoint,
    hyperdxUrl: firstPartyOtelUrl(parsed.hyperdxUrl) ?? parsed.hyperdxUrl,
  };
}

export const runtimeConfig = readRuntimeConfig();
