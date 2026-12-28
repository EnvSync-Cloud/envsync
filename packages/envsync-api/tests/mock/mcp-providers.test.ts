import { describe, expect, test } from "bun:test";

import { enterpriseProviders, EnterpriseProviderService } from "envsync-enterprise/services/enterprise-provider.service.ts";

import type { AgentRecord } from "@/services/mcp/agent-client.service";
import { callMcpTool, MCP_TOOLS } from "@/services/mcp/mcp-tool.service";
import { ONBOARDING_GUIDE } from "@/services/mcp/mcp-guide";
import {
	forbiddenProviderCredentialResponse,
	hasForbiddenProviderCredential,
	listSyncProviders,
	MCP_PROVIDER_CREDENTIAL_FORBIDDEN_CODE,
	MCP_PROVIDER_CREDENTIAL_FORBIDDEN_MESSAGE,
	providerSetupUrl,
	PROVIDER_SETUP_PATH,
} from "@/services/mcp/mcp-providers";
import { config } from "@/utils/env";

import { seedOrg } from "../helpers/db";

const ADVERTISED = /doppler|infisical|hashicorp|1password|onepassword/i;

function payload(body: unknown) {
	const result = body as { content?: Array<{ text?: string }>; structuredContent?: Record<string, unknown> };
	if (result.structuredContent) return result.structuredContent;
	return JSON.parse(result.content?.[0]?.text ?? "{}") as Record<string, unknown>;
}

describe("mcp provider catalog", () => {
	test("reads the runtime enterprise list and never advertises unsupported managers", async () => {
		const providers = await listSyncProviders();
		const ids = providers.map(provider => provider.id).sort();
		expect(ids).toEqual([...enterpriseProviders].sort());
		expect(ids).toEqual(EnterpriseProviderService.listProviders().map(provider => provider.id).sort());
		expect(JSON.stringify(providers)).not.toMatch(ADVERTISED);
		expect(providers.every(provider => Object.keys(provider).sort().join() === "id,name")).toBe(true);
	});

	test("setup URL is the org integrations page", () => {
		expect(providerSetupUrl("https://app.envsync.cloud/")).toBe(
			`https://app.envsync.cloud${PROVIDER_SETUP_PATH}`,
		);
		const setup = new URL(providerSetupUrl(config.DASHBOARD_URL));
		expect(setup.pathname).toBe(PROVIDER_SETUP_PATH);
	});

	test("rejects credential fields on the tool args", () => {
		expect(hasForbiddenProviderCredential({})).toBe(false);
		expect(hasForbiddenProviderCredential({ skip: true })).toBe(false);
		expect(hasForbiddenProviderCredential({ token: "ghs_xxx" })).toBe(true);
		expect(hasForbiddenProviderCredential({ access_token: "" })).toBe(true);
		expect(hasForbiddenProviderCredential({ auth_config: { token: "x" } })).toBe(true);
		expect(forbiddenProviderCredentialResponse()).toEqual({
			status: 422,
			body: {
				error: MCP_PROVIDER_CREDENTIAL_FORBIDDEN_MESSAGE,
				code: MCP_PROVIDER_CREDENTIAL_FORBIDDEN_CODE,
			},
		});
	});

	test("list_providers schema has no credential inputs", () => {
		const tool = MCP_TOOLS.find(item => item.name === "list_providers");
		expect(tool).toBeTruthy();
		expect(JSON.stringify(tool?.inputSchema)).not.toMatch(/token|secret|value|password|auth_config/i);
		expect(JSON.stringify(ONBOARDING_GUIDE.providers)).toContain("list_providers");
		expect(ONBOARDING_GUIDE.providers.skip_default).toBe(true);
		expect(JSON.stringify(ONBOARDING_GUIDE)).not.toMatch(ADVERTISED);
	});
});

describe("mcp list_providers tool", () => {
	test("returns the catalog and refuses tokens", async () => {
		const seed = await seedOrg();
		const agent: AgentRecord = {
			id: "agent-providers",
			org_id: seed.org.id,
			client_id: "agent-providers",
			client_name: "Providers",
			approval_status: "approved",
		};
		const grant = { scopes: ["mcp:guide.read"], elevatedUntil: null };

		const listed = await callMcpTool(agent, "list_providers", {}, grant);
		expect(listed.status).toBe(200);
		const body = payload(listed.body);
		expect(body.skip_default).toBe(true);
		expect(body.credentials).toBe("never");
		expect(body.setup_url).toBe(providerSetupUrl());
		expect((body.providers as Array<{ id: string }>).map(provider => provider.id).sort()).toEqual(
			[...enterpriseProviders].sort(),
		);
		expect(JSON.stringify(body)).not.toMatch(ADVERTISED);
		expect(JSON.stringify(body)).not.toMatch(/"token"\s*:/);

		const rejected = await callMcpTool(agent, "list_providers", { token: "ghs_xxx" }, grant);
		expect(rejected.status).toBe(422);
		expect((rejected.body as { code?: string }).code).toBe(MCP_PROVIDER_CREDENTIAL_FORBIDDEN_CODE);

		const unapproved = await callMcpTool(
			{ ...agent, approval_status: "pending" },
			"list_providers",
			{ token: "ghs_xxx" },
			grant,
		);
		expect(unapproved.status).toBe(403);
		expect((unapproved.body as { code?: string }).code).toBe("AGENT_NOT_APPROVED");
	});
});
