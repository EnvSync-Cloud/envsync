import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const routeSrc = fs.readFileSync(
	path.join(import.meta.dir, "../../../envsync-enterprise/src/routes/org-features.route.ts"),
	"utf8",
);

describe("org-features OpenAPI text", () => {
	test("GET and DELETE match the hosted developer floor", () => {
		expect(routeSrc).toContain("hosted developer floor");
		expect(routeSrc).toContain("all control flags false");
		expect(routeSrc).toContain("agentic_vault, agent_chat, mcp_server, project_integrations");
		expect(routeSrc).not.toContain("No row means unrestricted (full catalog)");
		expect(routeSrc).not.toMatch(/Grant deleted; organization unrestricted/);
	});
});
