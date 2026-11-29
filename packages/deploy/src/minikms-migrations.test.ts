import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

const repoRoot = path.resolve(import.meta.dir, "../../..");

test("miniKMS migrate commands apply every vendored migration", () => {
	const names = readdirSync(path.join(repoRoot, "docker/minikms/migrations"))
		.filter(name => name.endsWith(".sql"))
		.sort();
	expect(names).toContain("008_org_bootstrap_grants.sql");
	const sources = [
		"docker-compose.yaml",
		"docker-compose.prod.yaml",
		"packages/deploy/src/cli.ts",
	].map(file => readFileSync(path.join(repoRoot, file), "utf8"));
	for (const name of names) {
		for (const source of sources) {
			expect(source).toContain(`/migrations/${name}`);
			expect(source).toContain("ON_ERROR_STOP=1");
		}
	}
	const grant = readFileSync(path.join(repoRoot, "docker/minikms/migrations/008_org_bootstrap_grants.sql"), "utf8");
	expect(grant).not.toContain("INSERT INTO org_bootstrap_grants");
	expect(grant).toContain("to_regclass('org_bootstrap_grants')");
	const initial = readFileSync(path.join(repoRoot, "docker/minikms/migrations/001_initial_schema.sql"), "utf8");
	expect(initial).toContain("attname = 'set_id'");
	expect(initial).not.toMatch(/^CREATE UNIQUE INDEX IF NOT EXISTS idx_key_escrow_shares_org_index/m);
});
