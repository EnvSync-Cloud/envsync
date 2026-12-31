import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { scriptHashes, strictContentSecurityPolicy } from "../src/lib/csp";

const outDir = resolve(import.meta.dir, "../dist");
const html = readFileSync(resolve(outDir, "shell.html"), "utf8");
const policy = strictContentSecurityPolicy({
  scriptHashes: scriptHashes(html),
  connectSrc: [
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
  ],
});
const headersPath = resolve(outDir, "_headers");
const current = readFileSync(headersPath, "utf8");
if (current.includes("Content-Security-Policy:")) {
  process.exit(0);
}
const block = `/auth\n  Content-Security-Policy: ${policy}\n\n/shell\n  Content-Security-Policy: ${policy}\n`;
writeFileSync(headersPath, `${current.trimEnd()}\n\n${block}`);
if (policy.includes("'unsafe-inline'") || policy.includes("'unsafe-eval'") || policy.includes("*")) {
  throw new Error("auth CSP is not strict");
}
