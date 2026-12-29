import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";

const apiSrc = path.join(import.meta.dir, "../../src");

type CallName = "vault-session" | "encrypt" | "decrypt" | "batchEncrypt" | "batchDecrypt" | "machine-decrypt" | "machine-encrypt";
type CallClass = "user-request" | "job";

/** One entry per call, in file-name order. A new call fails this list.
 *
 * Entries marked `pending` classify calls that land with in-flight feature
 * work (PRs #281-#283). They are compared only once their file exists in this
 * tree, so the snapshot is merge-safe across stacked branches: it is green on
 * `dev` today and stays green when those branches pick this fixture up. */
const callSites: { file: string; call: CallName; class: CallClass; pending?: boolean }[] = [
	{ file: "helpers/env-pit-value.ts", call: "batchEncrypt", class: "job" },
	{ file: "helpers/env-pit-value.ts", call: "batchDecrypt", class: "job" },
	{ file: "helpers/key-store.ts", call: "encrypt", class: "job" },
	{ file: "helpers/key-store.ts", call: "decrypt", class: "job" },
	{ file: "services/access-tree.service.ts", call: "vault-session", class: "user-request", pending: true },
	{ file: "services/access-tree.service.ts", call: "vault-session", class: "user-request", pending: true },
	{ file: "services/ai-gateway.service.ts", call: "encrypt", class: "user-request" },
	{ file: "services/ai-gateway.service.ts", call: "encrypt", class: "user-request" },
	{ file: "services/ai-gateway.service.ts", call: "decrypt", class: "user-request" },
	{ file: "services/ai-gateway.service.ts", call: "decrypt", class: "user-request" },
	{ file: "services/app.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/app.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/certificate.service.ts", call: "machine-encrypt", class: "job" },
	{ file: "services/change_request_crypto.ts", call: "encrypt", class: "job" },
	{ file: "services/feature-flags.client.ts", call: "machine-decrypt", class: "job" },
	{ file: "services/feature-flags.client.ts", call: "decrypt", class: "job" },
	{ file: "services/gpg_key.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/gpg_key.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/gpg_key.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/gpg_key.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/gpg_key.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/gpg_key.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/key_validation.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/key_validation.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/mcp/mcp-platform.service.ts", call: "vault-session", class: "user-request", pending: true },
	{ file: "services/token-vault.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/token-vault.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/token-vault.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
	{ file: "services/vault_entry.service.ts", call: "vault-session", class: "user-request" },
];

const callPattern = /getVaultSessionToken\s*\(|kms\.(encrypt|decrypt|batchEncrypt|batchDecrypt)\s*\(|decryptWithMachineSession\s*\(|encryptWithMachineSession\s*\(/g;

function walk(dir: string): string[] {
	const files: string[] = [];
	for (const name of readdirSync(dir)) {
		const full = path.join(dir, name);
		if (statSync(full).isDirectory()) {
			files.push(...walk(full));
			continue;
		}
		if (name.endsWith(".ts")) files.push(full);
	}
	return files;
}

function callsIn(text: string): CallName[] {
	const found: CallName[] = [];
	for (const match of text.matchAll(callPattern)) {
		const index = match.index ?? 0;
		const before = text.slice(Math.max(0, index - 80), index);
		if (
			(match[0].startsWith("getVaultSessionToken")
				|| match[0].startsWith("decryptWithMachineSession")
				|| match[0].startsWith("encryptWithMachineSession"))
			&& /function\s+$/.test(before)
		) continue;
		if (match[0].startsWith("decryptWithMachineSession")) {
			found.push("machine-decrypt");
			continue;
		}
		if (match[0].startsWith("encryptWithMachineSession")) {
			found.push("machine-encrypt");
			continue;
		}
		found.push((match[1] ?? "vault-session") as CallName);
	}
	return found;
}

function discover(): { file: string; call: CallName }[] {
	const found: { file: string; call: CallName }[] = [];
	for (const file of walk(apiSrc).sort()) {
		const rel = path.relative(apiSrc, file);
		for (const call of callsIn(readFileSync(file, "utf8"))) {
			found.push({ file: rel, call });
		}
	}
	return found;
}

describe("fixture: kms-call-class", () => {
	test("a call split before the parenthesis is discovered", () => {
		const text = [
			"export async function getVaultSessionToken(",
			"\tuserId: string,",
			") {}",
			"return kms.encrypt",
			"(orgId, appId);",
			"return getVaultSessionToken",
			"(userId, orgId, \"vault:read\");",
		].join("\n");
		expect(callsIn(text)).toEqual(["encrypt", "vault-session"]);
	});

	test("every server-side KMS call is classified", () => {
		const found = discover();
		// Pending entries describe calls that land with in-flight feature work;
		// they count once their file exists in this tree.
		const expected = callSites.filter(site => !site.pending || existsSync(path.join(apiSrc, site.file)));
		expect(found).toEqual(expected.map(({ file, call }) => ({ file, call })));
		for (const site of callSites) {
			expect(site.class === "user-request" || site.class === "job").toBe(true);
		}
	});
});
