/**
 * Create the first organization on a self-hosted install, through the same
 * endpoint the guided /setup page uses. The path closes forever once any
 * organization exists: a second run exits non-zero with the 409 message.
 *
 *   ENVSYNC_API_URL=http://127.0.0.1:4000 \
 *   ENVSYNC_ORG_NAME="Acme" \
 *   ENVSYNC_ADMIN_EMAIL="owner@acme.example" \
 *   ENVSYNC_ADMIN_PASSWORD='ChangeMe!1a' \
 *   bun run scripts/bootstrap-first-org.ts
 *
 * When the install protects setup with ENVSYNC_SETUP_TOKEN, pass the same
 * value here (it is sent as X-EnvSync-Setup-Token and never echoed).
 *
 *   bun run scripts/bootstrap-first-org.ts --print-setup-token
 * generates a fresh setup token and shows it exactly once, as
 * `ENVSYNC_SETUP_TOKEN=...`, for the operator to set on the API.
 *
 *   ENVSYNC_API_INSECURE=1
 * skips TLS certificate verification (self-signed smoke environments only).
 */
import { randomBytes } from "node:crypto";

const api = (process.env.ENVSYNC_API_URL ?? "http://127.0.0.1:4000").replace(/\/$/, "");
const printToken = process.argv.includes("--print-setup-token");
const insecure = process.env.ENVSYNC_API_INSECURE === "1";

if (printToken) {
  console.log(`ENVSYNC_SETUP_TOKEN=es_setup_${randomBytes(24).toString("hex")}`);
  process.exit(0);
}

const orgName = process.env.ENVSYNC_ORG_NAME?.trim() ?? "";
const adminEmail = process.env.ENVSYNC_ADMIN_EMAIL?.trim() ?? "";
const adminPassword = process.env.ENVSYNC_ADMIN_PASSWORD ?? "";
const setupToken = process.env.ENVSYNC_SETUP_TOKEN?.trim() ?? "";

if (!orgName || !adminEmail || !adminPassword) {
  console.error(
    "Set ENVSYNC_ORG_NAME, ENVSYNC_ADMIN_EMAIL, and ENVSYNC_ADMIN_PASSWORD. " +
      "Use --print-setup-token to generate a one-time ENVSYNC_SETUP_TOKEN instead.",
  );
  process.exit(1);
}

const headers: Record<string, string> = { "content-type": "application/json" };
if (setupToken) {
  headers["X-EnvSync-Setup-Token"] = setupToken;
}

const response = await fetch(`${api}/api/setup/first-visit`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    org_name: orgName,
    org_slug: process.env.ENVSYNC_ORG_SLUG?.trim() || undefined,
    admin_email: adminEmail,
    admin_full_name: process.env.ENVSYNC_ADMIN_NAME?.trim() || undefined,
    admin_password: adminPassword,
  }),
  ...(insecure ? ({ tls: { rejectUnauthorized: false } } as unknown as RequestInit) : {}),
});

const body = (await response.json().catch(() => null)) as {
  error?: string;
  org_id?: string;
} | null;
if (!response.ok) {
  console.error(body?.error ?? `Setup failed (${response.status})`);
  process.exit(1);
}

console.log(`Organization ${body?.org_id ?? ""} is ready for ${adminEmail}.`);
console.log("Sign in at the dashboard. Further organizations stay on the deploy CLI.");
