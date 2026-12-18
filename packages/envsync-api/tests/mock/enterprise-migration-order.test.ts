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
	// 049 is the last core migration that had already executed. Later core
	// files (050_byok_agent and anything after it) are allowed, including
	// ones that sort between these enterprise names.
	const executedCoreHead = "049_access_tree_oauth_pending_unique";
	expect(core).toContain(executedCoreHead);
	expect(core).toContain("035_session_devices");
	expect(core).toContain("036_minikms_org_sessions");

	const ordered = [...core, ...enterprise].sort((left, right) => left.localeCompare(right));
	const executedCore = core.filter(name => name.localeCompare(executedCoreHead) <= 0);
	for (const name of executedCore) {
		expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf(name));
		expect(ordered.indexOf("051_dynamic_secret_egress")).toBeGreaterThan(ordered.indexOf(name));
	}
	expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf("035_session_devices"));
	expect(ordered.indexOf("050_agent_vault")).toBeGreaterThan(ordered.indexOf(executedCoreHead));
	expect(ordered.indexOf("051_dynamic_secret_egress")).toBeGreaterThan(ordered.indexOf("035_session_devices"));
	expect(ordered.indexOf("051_dynamic_secret_egress")).toBeGreaterThan(ordered.indexOf(executedCoreHead));
	expect(ordered.indexOf("051_dynamic_secret_egress")).toBeGreaterThan(ordered.indexOf("036_minikms_org_sessions"));
	expect(ordered.indexOf("051_dynamic_secret_egress")).toBeGreaterThan(ordered.indexOf("050_agent_vault"));
	expect(new Set(ordered).size).toBe(ordered.length);
});
