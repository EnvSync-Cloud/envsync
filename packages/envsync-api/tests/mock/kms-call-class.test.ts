import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, test } from "bun:test";

const apiSrc = path.join(import.meta.dir, "../../src");

/** Every server-side KMS use is either a user request or a background job. */
const callClass: Record<string, "user-request" | "job"> = {
	"services/vault_entry.service.ts": "user-request",
	"services/gpg_key.service.ts": "user-request",
	"services/key_validation.service.ts": "user-request",
	"services/app.service.ts": "user-request",
	"services/certificate.service.ts": "job",
	"services/change_request_crypto.ts": "job",
	"helpers/env-pit-value.ts": "job",
	"helpers/key-store.ts": "job",
};

const callPattern = /(?:await\s+getVaultSessionToken\s*\(|await\s+kms\.(?:encrypt|decrypt|batchEncrypt|batchDecrypt)\s*\()/;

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

describe("fixture: kms-call-class", () => {
	test("every server-side KMS call site is classified", () => {
		const found = new Set<string>();
		for (const file of walk(apiSrc)) {
			const text = readFileSync(file, "utf8");
			if (!callPattern.test(text)) continue;
			found.add(path.relative(apiSrc, file));
		}
		expect([...found].sort()).toEqual(Object.keys(callClass).sort());
	});
});
