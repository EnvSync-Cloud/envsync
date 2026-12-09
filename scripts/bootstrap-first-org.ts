/**
 * Create the first organization on a self-hosted install.
 *
 *   ENVSYNC_API_URL=http://127.0.0.1:4000 \
 *   ENVSYNC_ORG_NAME="Acme" \
 *   ENVSYNC_ADMIN_EMAIL="owner@acme.example" \
 *   ENVSYNC_ADMIN_PASSWORD='ChangeMe!1a' \
 *   bun run scripts/bootstrap-first-org.ts
 *
 *   bun run scripts/bootstrap-first-org.ts --broker-key
 * prints a 32-byte ENVSYNC_BROKER_DATA_KEY and does not call the API
 * unless the organization variables are set.
 */
import { randomBytes } from "node:crypto";

const api = (process.env.ENVSYNC_API_URL ?? "http://127.0.0.1:4000").replace(/\/$/, "");
const printKey = process.argv.includes("--broker-key");

if (printKey) {
	console.log(`ENVSYNC_BROKER_DATA_KEY=${randomBytes(32).toString("base64")}`);
}

const orgName = process.env.ENVSYNC_ORG_NAME?.trim() ?? "";
const adminEmail = process.env.ENVSYNC_ADMIN_EMAIL?.trim() ?? "";
const adminPassword = process.env.ENVSYNC_ADMIN_PASSWORD ?? "";

if (!orgName && !adminEmail && !adminPassword) {
	if (printKey) process.exit(0);
	console.error("Set ENVSYNC_ORG_NAME, ENVSYNC_ADMIN_EMAIL, and ENVSYNC_ADMIN_PASSWORD.");
	process.exit(1);
}

const response = await fetch(`${api}/api/setup/first-visit`, {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({
		org_name: orgName,
		org_slug: process.env.ENVSYNC_ORG_SLUG?.trim() || undefined,
		admin_email: adminEmail,
		admin_full_name: process.env.ENVSYNC_ADMIN_NAME?.trim() || undefined,
		admin_password: adminPassword,
	}),
});

const body = await response.json().catch(() => null);
if (!response.ok) {
	console.error(body?.error ?? `Setup failed (${response.status})`);
	process.exit(1);
}

console.log(`Organization ${body.org_id} is ready for ${adminEmail}.`);
console.log("Sign in at the dashboard. Further organizations stay on the deploy CLI.");
