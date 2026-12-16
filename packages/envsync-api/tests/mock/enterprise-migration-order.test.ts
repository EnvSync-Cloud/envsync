import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "bun:test";

function migrationNames(directory: string) {
	return readdirSync(directory)
		.filter(name => /^\d.*\.ts$/.test(name) && !name.endsWith(".test.ts"))
		.map(name => name.replace(/\.ts$/, ""))
		.sort((left, right) => left.localeCompare(right));
}

test("enterprise agent vault migrations sort after executed core names", () => {
	const enterpriseDir = path.join(import.meta.dir, "../../../envsync-enterprise/src/migrations");
	const coreDir = path.join(import.meta.dir, "../../src/libs/db/migrations");
	const enterprise = migrationNames(enterpriseDir);
	const core = migrationNames(coreDir);
	expect(enterprise).toContain("050_agent_vault");
	expect(enterprise).toContain("051_dynamic_secret_egress");
	expect(enterprise).not.toContain("035_agent_vault");
	expect(enterprise).not.toContain("036_dynamic_secret_egress");
	expect(core.at(-1)).toBe("049_access_tree_oauth_pending_unique");

	const ordered = [...core, ...enterprise].sort((left, right) => left.localeCompare(right));
	expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf("035_session_devices"));
	expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf("049_access_tree_oauth_pending_unique"));
	expect(ordered.indexOf("051_dynamic_secret_egress")).toBeGreaterThan(ordered.indexOf("036_minikms_org_sessions"));
	expect(ordered.indexOf("051_dynamic_secret_egress")).toBe(ordered.indexOf("050_agent_vault") + 1);
	expect(new Set(ordered).size).toBe(ordered.length);
});
