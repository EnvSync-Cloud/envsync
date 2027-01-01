import { describe, expect, test } from "bun:test";

import {
	AGENT_GUIDE_ONBOARDING_URI,
	agentGuideResources,
	ONBOARDING_GUIDE,
	readAgentGuide,
} from "@/services/mcp/mcp-guide";
import { MCP_TOOLS } from "@/services/mcp/mcp-tool.service";
import { MCP_SECRET_VALUE_FORBIDDEN_CODE } from "@/services/mcp/mcp-secret-guardrail";

describe("mcp agent guide", () => {
	test("onboarding page covers URL-only MCP, CLI-only values, and envsyncrc.toml", () => {
		const text = JSON.stringify(ONBOARDING_GUIDE);
		expect(ONBOARDING_GUIDE.name).toBe("onboarding");
		expect(ONBOARDING_GUIDE.mcp.skip_consent).toBe(false);
		expect(ONBOARDING_GUIDE.mcp.auth).toBe("oauth_2.1_dcr_pkce");
		expect(ONBOARDING_GUIDE.mcp.config).toContain("URL only");
		expect(ONBOARDING_GUIDE.secrets.code).toBe(MCP_SECRET_VALUE_FORBIDDEN_CODE);
		expect(ONBOARDING_GUIDE.secrets.add).toContain("Secrets page");
		expect(ONBOARDING_GUIDE.secrets).not.toHaveProperty("cli");
		expect(ONBOARDING_GUIDE.variables.cli).toEqual(["envsync push", "envsync pull"]);
		expect(ONBOARDING_GUIDE.example.project_file).toBe("envsyncrc.toml");
		expect(ONBOARDING_GUIDE.example.onboard).toBe("envsync onboard --json");
		expect(ONBOARDING_GUIDE.mcp.url).toBe("https://mcp.envsync.cloud/mcp");
		expect(text).toContain("envsync onboard");
		expect(text).toContain("envsyncrc.toml");
		expect(text).not.toContain("envsync sync");
		expect(text).not.toContain("~/.envsyncrc.toml");
		expect(text).not.toMatch(/"value"\s*:/);
		expect(ONBOARDING_GUIDE.providers.skip_default).toBe(true);
		expect(ONBOARDING_GUIDE.providers.tool).toBe("list_providers");
		expect(ONBOARDING_GUIDE.providers.credentials).toBe("never");
		expect(text).toContain("default skip");
		expect(text).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);
	});

	test("onboarding is a listed resource and readable by uri", () => {
		const resources = agentGuideResources(MCP_TOOLS);
		expect(resources[0]).toEqual({
			uri: AGENT_GUIDE_ONBOARDING_URI,
			name: "onboarding",
			description: ONBOARDING_GUIDE.description,
			mimeType: "application/json",
		});
		expect(readAgentGuide(MCP_TOOLS, AGENT_GUIDE_ONBOARDING_URI)).toEqual(ONBOARDING_GUIDE);
		expect(readAgentGuide(MCP_TOOLS, "envsync://agent-guide/tools/onboarding")).toEqual(ONBOARDING_GUIDE);
	});

	test("write tool pages send secret values to the dashboard Secrets page", () => {
		const create = MCP_TOOLS.find(tool => tool.name === "create_secret");
		const modify = MCP_TOOLS.find(tool => tool.name === "modify_secret");
		expect(create?.description).toContain(MCP_SECRET_VALUE_FORBIDDEN_CODE);
		expect(create?.description).toContain("Secrets page");
		expect(create?.description).toContain("Do not use envsync push");
		expect(JSON.stringify(create?.inputSchema)).not.toContain("value");
		expect(modify?.description).toContain(MCP_SECRET_VALUE_FORBIDDEN_CODE);
		expect(modify?.description).toContain("Secrets page");
		const createPage = readAgentGuide(MCP_TOOLS, "envsync://agent-guide/tools/create_secret");
		expect(createPage?.example).toEqual({ app_id: "app", env_type_id: "env", key: "TOKEN" });
		const modifyPage = readAgentGuide(MCP_TOOLS, "envsync://agent-guide/tools/modify_secret");
		expect(JSON.stringify(modifyPage?.example)).not.toMatch(/"value"\s*:/);
	});
});
