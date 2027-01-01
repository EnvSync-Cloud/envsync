import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { scriptHashes, strictContentSecurityPolicy } from "../src/lib/csp";

const CONNECT_SRC = [
  "https://api.envsync.cloud",
  "https://auth.envsync.cloud",
  "https://app.envsync.cloud",
  "https://t.envsync.cloud",
  "http://api.localhost:4000",
  "http://auth.localhost:8080",
  "http://app.localhost:8001",
  "http://api.lvh.me:4000",
  "http://auth.lvh.me:8080",
  "http://app.lvh.me:8001",
  "http://localhost:4000",
  "http://localhost:8080",
  "http://localhost:14318",
];

/**
 * Hash every inline script in the /auth shell and attach that policy to `/auth`.
 * A previous `/shell` block is removed so the header file stays one policy.
 */
export function authHeadersFile(current: string, html: string): string {
  const policy = strictContentSecurityPolicy({
    scriptHashes: scriptHashes(html),
    connectSrc: CONNECT_SRC,
  });
  if (
    policy.includes("'unsafe-inline'") ||
    policy.includes("'unsafe-eval'") ||
    policy.includes("*")
  ) {
    throw new Error("auth CSP is not strict");
  }
  const kept: string[] = [];
  let skip = false;
  for (const line of current.split(/\r?\n/)) {
    const pathLine = line.length > 0 && !/^[ \t#]/.test(line);
    if (pathLine) skip = line.trim() === "/auth" || line.trim() === "/shell";
    if (!skip) kept.push(line);
  }
  const base = kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  return `${base}\n\n/auth\n  Content-Security-Policy: ${policy}\n`;
}

if (import.meta.main) {
  const outDir = resolve(import.meta.dir, "../dist");
  const html = readFileSync(resolve(outDir, "auth.html"), "utf8");
  const headersPath = resolve(outDir, "_headers");
  writeFileSync(headersPath, authHeadersFile(readFileSync(headersPath, "utf8"), html));
}
