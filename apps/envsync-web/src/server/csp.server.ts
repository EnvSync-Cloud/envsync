import { createHash } from "node:crypto";

import { firstPartyOtelUrl } from "../telemetry/first-party-otel";
import { browserTelemetry } from "./env.server";

/** Strict policy for dashboard documents. No unsafe-inline, unsafe-eval, or wildcard sources. */
export function dashboardContentSecurityPolicy(html: string, connectSrc: string[]): string {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    const body = match[1];
    if (!body) continue;
    hashes.push(`'sha256-${createHash("sha256").update(body).digest("base64")}'`);
  }
  const script = ["'self'", ...hashes].join(" ");
  const connect = ["'self'", ...connectSrc].join(" ");
  return [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
}

/** An http(s) origin, or nothing. A wildcard host is not a source. */
function httpOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (url.hostname.includes("*") || url.origin.includes("*")) return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

/**
 * API, auth, and this dashboard, plus the telemetry origins the page will call.
 * Bun and the Worker both read this at request time. The Worker copies its bindings
 * onto `process.env` before the document policy is set.
 */
export function dashboardConnectSources(env: Record<string, string | undefined> = process.env): string[] {
  const sources = new Set<string>();
  for (const name of ["API_URL", "VITE_API_BASE_URL", "ATRIUM_ISSUER", "ATRIUM_PUBLIC_URL", "DASHBOARD_URL"]) {
    const origin = httpOrigin(env[name]);
    if (origin) sources.add(origin);
  }
  const { posthog, telemetry } = browserTelemetry(env);
  // posthog-js stays idle without a project key, including when the host falls back to t.envsync.cloud.
  if (posthog.key && !posthog.disabled) {
    const origin = httpOrigin(posthog.host);
    if (origin) sources.add(origin);
  }
  // Traces, logs, and metrics use the rewritten collector. obs.<root> is t.<root>/obs in the browser.
  if (!telemetry.disabled) {
    const origin = httpOrigin(firstPartyOtelUrl(telemetry.url) ?? telemetry.url);
    if (origin) sources.add(origin);
  }
  return [...sources];
}
