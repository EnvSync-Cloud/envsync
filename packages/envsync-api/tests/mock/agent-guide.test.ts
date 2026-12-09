import { describe, expect, test } from "bun:test";

import {
	agentGuideText,
	AGENT_GUIDE_URI,
	guidePrompts,
	guideResources,
	isCudTool,
	isSecretWriteTool,
	MCP_CLI_ONLY_MESSAGE,
	MCP_TOOLS,
} from "@/services/mcp/agent-guide";

describe("agent guide", () => {
	test("publishes a page for every tool and marks secret writes", () => {
		const resources = guideResources();
		expect(resources.some(resource => resource.uri === AGENT_GUIDE_URI)).toBe(true);
		for (const tool of MCP_TOOLS) {
			expect(resources.some(resource => resource.uri === `${AGENT_GUIDE_URI}/tools/${tool.name}`)).toBe(true);
			const page = agentGuideText(`${AGENT_GUIDE_URI}/tools/${tool.name}`);
			expect(page?.includes(tool.description)).toBe(true);
		}
		expect(guidePrompts().map(prompt => prompt.name)).toEqual(["agent_guide"]);
		expect(agentGuideText()?.includes(MCP_CLI_ONLY_MESSAGE)).toBe(true);
		expect(isSecretWriteTool("create_secret")).toBe(true);
		expect(isSecretWriteTool("update_secret")).toBe(true);
		expect(isSecretWriteTool("delete_secret")).toBe(true);
		expect(isCudTool("get_secret")).toBe(false);
		expect(isSecretWriteTool("token_vault_request_secret")).toBe(false);
		expect(agentGuideText("envsync://missing")).toBeNull();
	});
});
