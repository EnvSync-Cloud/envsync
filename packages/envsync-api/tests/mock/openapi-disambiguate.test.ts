import { describe, expect, test } from "bun:test";

import { enterpriseManagementModules } from "envsync-enterprise";

import { createApiApp } from "@/app/factory";
import {
	disambiguateOpenApiOperationIds,
	findDuplicateOperationIds,
	includeUsedOpenApiTags,
	requireDocumentedRequestBodies,
	type OpenApiDocument,
} from "@/libs/openapi-disambiguate";
import {
	clearManagementModulesForTests,
	MANAGE_API_PREFIX,
	registerManagementModules,
} from "@/modules/load-modules";

describe("OpenAPI operationId disambiguation", () => {
	test("disambiguateOpenApiOperationIds prefixes colliding manage ops", () => {
		const doc: OpenApiDocument = {
			paths: {
				"/api/onboarding/org": {
					post: { operationId: "createOrgInvite" },
				},
				[`${MANAGE_API_PREFIX}/onboarding/org`]: {
					post: { operationId: "createOrgInvite" },
				},
				[`${MANAGE_API_PREFIX}/license/status`]: {
					get: { operationId: "getManagementLicenseStatus" },
				},
			},
		};
		disambiguateOpenApiOperationIds(doc);
		expect(doc.paths!["/api/onboarding/org"]!.post).toMatchObject({
			operationId: "createOrgInvite",
		});
		expect(doc.paths![`${MANAGE_API_PREFIX}/onboarding/org`]!.post).toMatchObject({
			operationId: "manageCreateOrgInvite",
		});
		expect(doc.paths![`${MANAGE_API_PREFIX}/license/status`]!.get).toMatchObject({
			operationId: "getManagementLicenseStatus",
		});
		expect(findDuplicateOperationIds(doc).size).toBe(0);
	});

	test("requireDocumentedRequestBodies marks only the account routes that reject a missing body", () => {
		const doc: OpenApiDocument = {
			paths: {
				"/api/user/me/password": {
					post: {
						operationId: "setOwnPassword",
						requestBody: { content: { "application/json": { schema: { type: "object" } } } },
					},
				},
				"/api/user/me/mfa/confirm": {
					post: {
						operationId: "confirmMfa",
						requestBody: { content: { "application/json": { schema: { type: "object" } } } },
					},
				},
				"/api/user/me/mfa/disable": {
					post: {
						operationId: "disableMfa",
						requestBody: { content: { "application/json": { schema: { type: "object" } } } },
					},
				},
				"/api/user/me/passkeys/register/finish": {
					post: {
						operationId: "finishPasskeyRegister",
						requestBody: { content: { "application/json": { schema: { type: "object" } } } },
					},
				},
				"/api/user/me/passkeys/{id}": {
					patch: {
						operationId: "renamePasskey",
						requestBody: { content: { "application/json": { schema: { type: "object" } } } },
					},
				},
				"/api/user/{id}": {
					patch: {
						operationId: "updateUser",
						requestBody: { content: { "application/json": { schema: { type: "object" } } } },
					},
				},
			},
		};
		requireDocumentedRequestBodies(doc);
		expect(doc.paths!["/api/user/me/password"]!.post).toMatchObject({
			requestBody: { required: true },
		});
		expect(doc.paths!["/api/user/me/mfa/confirm"]!.post).toMatchObject({
			requestBody: { required: true },
		});
		expect(doc.paths!["/api/user/me/mfa/disable"]!.post).toMatchObject({
			requestBody: { required: true },
		});
		expect(doc.paths!["/api/user/me/passkeys/register/finish"]!.post).toMatchObject({
			requestBody: { required: true },
		});
		expect(doc.paths!["/api/user/me/passkeys/{id}"]!.patch).toMatchObject({
			requestBody: { required: true },
		});
		expect(doc.paths!["/api/user/{id}"]!.patch).toMatchObject({
			requestBody: { content: { "application/json": { schema: { type: "object" } } } },
		});
		expect(
			(doc.paths!["/api/user/{id}"]!.patch as { requestBody?: { required?: boolean } }).requestBody
				?.required,
		).toBeUndefined();
	});

	test("includeUsedOpenApiTags keeps declared descriptions and appends tags operations use", () => {
		const enterprise =
			"**Only available in Enterprise deployment.** Served at `/api/v1/manage/{module}/...` on this API process (not a separate service).";
		const doc: OpenApiDocument = {
			tags: [{ name: "License", description: enterprise }, { name: "License", description: "duplicate" }],
			paths: {
				"/api/user": { get: { operationId: "listUsers", tags: ["Users"] } },
				"/api/v1/manage/license/status": {
					get: { operationId: "getManagementLicenseStatus", tags: ["License"] },
				},
				"/api/acme/{orgSlug}/directory": {
					get: { operationId: "getPublicAcmeDirectory", tags: ["ACME", "Users"] },
				},
			},
		};
		includeUsedOpenApiTags(doc);
		expect(doc.tags).toEqual([
			{ name: "License", description: enterprise },
			{ name: "Users" },
			{ name: "ACME" },
		]);
	});

	test("unified core+manage /openapi has unique operationIds", async () => {
		clearManagementModulesForTests();
		registerManagementModules(enterpriseManagementModules);
		const app = await createApiApp("core");
		const res = await app.request("http://localhost/openapi");
		expect(res.status).toBe(200);
		const spec = (await res.json()) as OpenApiDocument;
		const dups = findDuplicateOperationIds(spec);
		expect(dups.size).toBe(0);
		const paths = Object.keys(spec.paths ?? {});
		expect(paths.some(p => p.startsWith(`${MANAGE_API_PREFIX}/`))).toBe(true);
		expect(paths.some(p => p.startsWith("/api/") && !p.startsWith(MANAGE_API_PREFIX))).toBe(
			true,
		);
		expect(paths).toContain("/api/auth/sessions/{deviceId}/approve");
		expect(paths).toContain(`${MANAGE_API_PREFIX}/license/status`);
		const schemas = (
			spec.components as { schemas?: Record<string, { properties?: Record<string, unknown> }> }
		)?.schemas;
		expect(schemas?.SessionDevice?.properties).toHaveProperty("approval_status");
		expect(schemas?.SessionDeviceList?.properties).toHaveProperty("device_approval");

		const exchange = spec.paths?.["/api/access/web/exchange"]?.post as {
			requestBody?: {
				required?: boolean;
				content?: { "application/json"?: { schema?: { required?: string[]; properties?: object } } };
			};
		};
		expect(exchange?.requestBody?.required).toBe(true);
		// PKCE password-code exchange sends code + code_verifier. state stays optional.
		const exchangeSchema = exchange?.requestBody?.content?.["application/json"]?.schema;
		expect(exchangeSchema?.required).toEqual(["code"]);
		expect(exchangeSchema?.properties).toHaveProperty("state");
		expect(exchangeSchema?.properties).toHaveProperty("code_verifier");
		expect(exchangeSchema?.properties).toHaveProperty("device_label");

		for (const [path, operationId] of [
			["/api/user/me/password", "setOwnPassword"],
			["/api/user/me/mfa/confirm", "confirmMfa"],
			["/api/user/me/mfa/disable", "disableMfa"],
			["/api/user/me/passkeys/register/finish", "finishPasskeyRegister"],
		] as const) {
			const operation = spec.paths?.[path]?.post as {
				operationId?: string;
				requestBody?: { required?: boolean };
			};
			expect(operation?.operationId).toBe(operationId);
			expect(operation?.requestBody?.required).toBe(true);
		}
		const renamePasskey = spec.paths?.["/api/user/me/passkeys/{id}"]?.patch as {
			operationId?: string;
			requestBody?: { required?: boolean };
		};
		expect(renamePasskey?.operationId).toBe("renamePasskey");
		expect(renamePasskey?.requestBody?.required).toBe(true);
		expect(spec.paths?.["/api/user/me/passkeys"]?.get).toBeDefined();
		expect(spec.paths?.["/api/user/me/passkeys/register/begin"]?.post).toBeDefined();
		expect(spec.paths?.["/api/user/me/passkeys/{id}"]?.delete).toBeDefined();

		const chat = spec.paths?.["/api/ai/v1/chat/completions"]?.post as {
			requestBody?: unknown;
		};
		expect(chat?.requestBody).toBeDefined();
		expect(JSON.stringify(chat)).toContain("text/event-stream");
		expect(JSON.stringify(chat).toLowerCase()).toContain("stream");
		const anthropicMessages = spec.paths?.["/api/ai/anthropic/v1/messages"]?.post as {
			operationId?: string;
		};
		expect(anthropicMessages?.operationId).toBe("aiAnthropicMessages");
		const anthropicCount = spec.paths?.["/api/ai/anthropic/v1/messages/count_tokens"]?.post as {
			operationId?: string;
		};
		expect(anthropicCount?.operationId).toBe("aiAnthropicCountTokens");
		const modelPaths = Object.keys(spec.paths ?? {}).filter(
			p => p.includes("/ai/model") || p.includes("/ai/anthropic"),
		);
		expect(modelPaths).toContain("/api/ai/anthropic/v1/messages");
		expect(modelPaths).toContain("/api/ai/anthropic/v1/messages/count_tokens");
		expect(modelPaths.some(p => p.startsWith("/api/ai/model"))).toBe(true);
		const modelPath = modelPaths.find(p => p.startsWith("/api/ai/model")) as string;
		const modelProxy = spec.paths?.[modelPath]?.post as {
			operationId?: string;
		};
		expect(modelProxy?.operationId).toBe("aiModelProxy");
		expect(
			(spec.paths?.["/api/ai/gateways"]?.post as { requestBody?: unknown })?.requestBody,
		).toBeDefined();
		expect(
			(spec.paths?.["/api/ai/gateways/{id}"]?.patch as { requestBody?: unknown })?.requestBody,
		).toBeDefined();
		expect(spec.paths?.["/api/ai/agent/conversations/{id}"]?.delete).toBeDefined();
		expect(schemas?.CreateAiGatewayRequest).toBeDefined();
		expect(schemas?.AiChatCompletionsRequest).toBeDefined();

		for (const [path, method, operationId] of [
			["/api/mcp/agent-access", "get", "listMcpAgentAccess"],
			["/api/mcp/agent-access/{id}/approve", "post", "approveMcpAgentAccess"],
			["/api/mcp/agent-access/{id}/revoke", "post", "revokeMcpAgentAccess"],
			["/api/mcp/agent-dcr", "get", "getMcpAgentDcr"],
			["/api/mcp/agent-dcr", "patch", "updateMcpAgentDcr"],
			["/api/mcp/change-requests", "get", "listMcpChangeRequests"],
			["/api/mcp/change-requests/{id}/approve", "post", "approveMcpChangeRequest"],
			["/api/token_vault/access", "get", "listTokenVaultAccess"],
			["/api/token_vault/access", "post", "createTokenVaultAccess"],
			["/api/token_vault/access/{name}", "get", "getTokenVaultAccess"],
			["/api/token_vault/access/{name}/integrations/{id}", "delete", "deleteTokenVaultAccessIntegration"],
			["/api/token_vault/access/{name}/inject", "post", "injectTokenVaultAccess"],
			["/api/token_vault/access/{name}/env", "post", "resolveTokenVaultAccessEnv"],
			["/api/auth/logout", "post", "logoutCliSession"],
			["/api/webhook/{id}/test", "post", "testWebhook"],
		] as const) {
			const operation = spec.paths?.[path]?.[method] as { operationId?: string } | undefined;
			expect(operation?.operationId).toBe(operationId);
		}

		const tokenVaultWrites = [
			["/api/token_vault/settings", "put", "SetTokenVaultEnabledRequest"],
			["/api/token_vault/attachments", "post", "CreateTokenVaultAttachmentRequest"],
			["/api/token_vault/collections/{reference}", "post", "StoreTokenVaultCollectionRequest"],
			["/api/token_vault/sessions", "post", "StoreTokenVaultSessionRequest"],
			["/api/machine_vault/step-up/cli", "post", "CompleteCliMachineVaultStepUpRequest"],
			["/api/machine_vault/step-up/exchange", "post", "ExchangeMachineVaultStepUpRequest"],
		] as const;
		for (const [path, method] of tokenVaultWrites) {
			const operation = spec.paths?.[path]?.[method] as { requestBody?: unknown };
			expect(operation?.requestBody).toBeDefined();
		}
		expect(schemas?.SetTokenVaultEnabledRequest).toBeDefined();
		expect(schemas?.CreateTokenVaultAttachmentRequest).toBeDefined();
		expect(schemas?.StoreTokenVaultCollectionRequest).toBeDefined();
		expect(schemas?.StoreTokenVaultSessionRequest).toBeDefined();
		expect(schemas?.CompleteCliMachineVaultStepUpRequest).toBeDefined();
		expect(schemas?.ExchangeMachineVaultStepUpRequest).toBeDefined();
		expect(schemas?.InjectTokenVaultAccessRequest).toBeDefined();
		expect(schemas?.UpdateMcpAgentDcrRequest).toBeDefined();
		expect(schemas?.RefreshWebSessionRequest).toBeDefined();
		expect(schemas?.BeginMachineVaultStepUpRequest).toBeDefined();
		expect(schemas?.BeginMachineVaultStepUpResponse).toBeDefined();
		expect(schemas?.CreateOrgCaCsrResponse).toBeDefined();
		expect(schemas?.ListTokenVaultRequestsResponse).toBeDefined();

		const bodyReadingMutations = [
			["/api/access/web/exchange", "post", "exchangeWebLogin"],
			["/api/access/web/refresh", "post", "refreshWebSession"],
			["/api/machine_vault/step-up", "post", "beginMachineVaultStepUp"],
			["/api/mcp/change-requests/{id}/approve", "post", "approveMcpChangeRequest"],
			["/api/token_vault/requests/{reference}/authorize", "post", "authorizeTokenVaultRequest"],
			["/api/token_vault/mcp", "post", "callTokenVaultMcp"],
			["/api/mcp", "post", "callMcpJsonRpc"],
			["/api/mcp/oauth/register", "post", "registerMcpOauthClient"],
			["/api/mcp/oauth/token", "post", "issueMcpOauthToken"],
			["/api/mcp/oauth/execute", "post", "executeMcpOauthGrant"],
			["/api/saml/acs/{orgId}", "post", "handlePublicSamlAcs"],
			["/api/acme/{orgSlug}/new-account", "post", "createPublicAcmeAccount"],
			["/api/acme/{orgSlug}/new-order", "post", "createPublicAcmeOrder"],
			["/api/acme/{orgSlug}/order/{orderId}/finalize", "post", "finalizePublicAcmeOrder"],
			["/api/acme/{orgSlug}/revoke-cert", "post", "revokePublicAcmeCertificate"],
		] as const;
		for (const [path, method, operationId] of bodyReadingMutations) {
			const operation = spec.paths?.[path]?.[method] as {
				operationId?: string;
				requestBody?: { content?: Record<string, { schema?: unknown }> };
			};
			expect(operation?.operationId).toBe(operationId);
			expect(requestBodySchema(operation)).toBeDefined();
			expect(isEmptyObjectSchema(requestBodySchema(operation))).toBe(false);
		}

		const emptyBodySchemas: string[] = [];
		for (const [path, item] of Object.entries(spec.paths ?? {})) {
			if (!item || typeof item !== "object") continue;
			for (const [method, raw] of Object.entries(item as Record<string, unknown>)) {
				if (!["post", "put", "patch"].includes(method)) continue;
				if (!raw || typeof raw !== "object") continue;
				const op = raw as {
					operationId?: string;
					requestBody?: { content?: Record<string, { schema?: unknown }> };
				};
				if (!op.requestBody) continue;
				if (isEmptyObjectSchema(requestBodySchema(op))) {
					emptyBodySchemas.push(`${method.toUpperCase()} ${path} (${op.operationId ?? "no-id"})`);
				}
			}
		}
		expect(emptyBodySchemas).toEqual([]);

		const deletePolicy = spec.paths?.["/api/ai/policies/{id}"]?.delete as {
			responses?: Record<string, unknown>;
		};
		expect(deletePolicy?.responses?.["204"]).toBeDefined();
		expect(spec.paths?.["/api/mcp/oauth/client"]?.get).toBeDefined();
		expect(spec.paths?.["/api/acme/{orgSlug}/directory"]?.get).toBeDefined();

		const docTagNames = new Set(
			(spec.tags ?? []).flatMap(tag => {
				if (typeof tag === "string") return tag ? [tag] : [];
				return tag.name ? [tag.name] : [];
			}),
		);
		const usedTags = new Set<string>();
		for (const item of Object.values(spec.paths ?? {})) {
			if (!item || typeof item !== "object") continue;
			for (const [method, raw] of Object.entries(item)) {
				if (!["get", "post", "put", "patch", "delete"].includes(method)) continue;
				if (!raw || typeof raw !== "object") continue;
				const tags = (raw as { tags?: unknown }).tags;
				if (!Array.isArray(tags)) continue;
				for (const tag of tags) {
					if (typeof tag === "string") usedTags.add(tag);
				}
			}
		}
		expect([...usedTags].filter(tag => !docTagNames.has(tag))).toEqual([]);
		const license = (spec.tags ?? []).find(tag => typeof tag !== "string" && tag.name === "License");
		expect(license).toMatchObject({
			description:
				"**Only available in Enterprise deployment.** Served at `/api/v1/manage/{module}/...` on this API process (not a separate service).",
		});

		// These mutations read no JSON body: path params, headers, or server-side state only.
		for (const [path, method, operationId] of [
			["/api/user/password/{id}", "patch", "updatePassword"],
			["/api/v1/manage/license/activate", "post", "activateManagementLicense"],
			["/api/v1/manage/kms/attach", "post", "attachOrgKms"],
			["/api/v1/manage/kms/detach", "post", "detachOrgKms"],
			["/api/v1/manage/kms/{orgId}/break-glass-detach", "post", "breakGlassDetachOrgKms"],
			["/api/v1/manage/kms/verify", "post", "verifyOrgKms"],
			["/api/v1/manage/kms/rotate-kek", "post", "rotateOrgKmsKek"],
			["/api/v1/manage/acme/eab", "post", "createAcmeEab"],
			["/api/access/cli/session", "post", "registerCliSession"],
			["/api/token_vault/access/{name}/env", "post", "resolveTokenVaultAccessEnv"],
		] as const) {
			const operation = spec.paths?.[path]?.[method] as {
				operationId?: string;
				requestBody?: unknown;
			};
			expect(operation?.operationId).toBe(operationId);
			expect(operation?.requestBody).toBeUndefined();
		}
	});
});

function requestBodySchema(op: {
	requestBody?: { content?: Record<string, { schema?: unknown }> };
}): unknown {
	const content = op.requestBody?.content;
	if (!content) return undefined;
	const first = Object.values(content)[0];
	return first?.schema;
}

function isEmptyObjectSchema(schema: unknown): boolean {
	if (schema === undefined || schema === null) return true;
	if (typeof schema !== "object") return false;
	const keys = Object.keys(schema as object);
	return keys.length === 0;
}
