/**
 * The hosted build knows its API origin, and every other origin follows from it.
 * Local origins return null so the checked-in `public/runtime-config.js` stays.
 */
export function hostedRuntimeConfig(env: Record<string, string | undefined>) {
  const api = env.VITE_API_BASE_URL;
  if (!api || !URL.canParse(api)) return null;
  const { hostname, protocol } = new URL(api);
  if (
    hostname === "localhost" ||
    hostname === "lvh.me" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".lvh.me")
  ) {
    return null;
  }

  const root = hostname.replace(/^api\./, "");
  const track = `${protocol}//t.${root}`;
  const docsUrl = env.VITE_DOCS_URL || "https://docs.envsync.cloud";
  return {
    apiBaseUrl: api.replace(/\/$/, ""),
    appBaseUrl: `${protocol}//app.${root}`,
    authBaseUrl: `${protocol}//auth.${root}`,
    webClientId: "envsync-web",
    docsUrl,
    apiDocsUrl: env.VITE_API_DOCS_URL || `${docsUrl.replace(/\/$/, "")}/api`,
    contactHref: env.VITE_CONTACT_HREF || "mailto:team@envsync.cloud",
    otelEndpoint: `${track}/obs`,
    hyperdxUrl: `${track}/obs`,
    hyperdxApiKey: env.VITE_HYPERDX_API_KEY || undefined,
    hyperdxDisabled: env.VITE_HYPERDX_DISABLED === "true",
    posthogKey: env.VITE_POSTHOG_KEY || env.VITE_POSTHOG_PROJECT_TOKEN || undefined,
    posthogHost: env.VITE_POSTHOG_HOST || `${track}/ph`,
    posthogDisabled: env.VITE_POSTHOG_DISABLED === "true",
  };
}

/** `scripts/selfhost-smoke.ts` parses this exact shape, so keep the assignment and `;`. */
export function runtimeConfigScript(config: object): string {
  return `window.__ENVSYNC_RUNTIME_CONFIG__ = ${JSON.stringify(config, null, 2)};\n`;
}
