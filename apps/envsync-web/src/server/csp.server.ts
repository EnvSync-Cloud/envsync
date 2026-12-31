import { createHash } from "node:crypto";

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

export function dashboardConnectSources(): string[] {
  const sources = new Set<string>();
  for (const name of ["API_URL", "VITE_API_BASE_URL", "ATRIUM_ISSUER", "ATRIUM_PUBLIC_URL", "DASHBOARD_URL"]) {
    const value = process.env[name];
    if (!value) continue;
    try {
      sources.add(new URL(value).origin);
    } catch {
      // Ignore a value that is not an absolute URL.
    }
  }
  return [...sources];
}
