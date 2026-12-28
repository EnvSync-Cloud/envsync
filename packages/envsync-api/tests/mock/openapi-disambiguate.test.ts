import { describe, expect, test } from "bun:test";

import { enterpriseManagementModules } from "envsync-enterprise";

import { createApiApp } from "@/app/factory";
import {
	disambiguateOpenApiOperationIds,
	findDuplicateOperationIds,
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
		expect(doc.paths!["/api/user/{id}"]!.patch).toMatchObject({
			requestBody: { content: { "application/json": { schema: { type: "object" } } } },
		});
		expect(
			(doc.paths!["/api/user/{id}"]!.patch as { requestBody?: { required?: boolean } }).requestBody
				?.required,
		).toBeUndefined();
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
		expect(exchange?.requestBody?.content?.["application/json"]?.schema?.required).toEqual([
			"code",
			"state",
		]);
		expect(exchange?.requestBody?.content?.["application/json"]?.schema?.properties).toHaveProperty(
			"device_label",
		);

		for (const [path, operationId] of [
			["/api/user/me/password", "setOwnPassword"],
			["/api/user/me/mfa/confirm", "confirmMfa"],
			["/api/user/me/mfa/disable", "disableMfa"],
		] as const) {
			const operation = spec.paths?.[path]?.post as {
				operationId?: string;
				requestBody?: { required?: boolean };
			};
			expect(operation?.operationId).toBe(operationId);
			expect(operation?.requestBody?.required).toBe(true);
		}

		const chat = spec.paths?.["/api/ai/v1/chat/completions"]?.post as {
			requestBody?: unknown;
		};
		expect(chat?.requestBody).toBeDefined();
		expect(JSON.stringify(chat)).toContain("text/event-stream");
		expect(JSON.stringify(chat).toLowerCase()).toContain("stream");
		expect(
			(spec.paths?.["/api/ai/gateways"]?.post as { requestBody?: unknown })?.requestBody,
		).toBeDefined();
		expect(
			(spec.paths?.["/api/ai/gateways/{id}"]?.patch as { requestBody?: unknown })?.requestBody,
		).toBeDefined();
		expect(spec.paths?.["/api/ai/agent/conversations/{id}"]?.delete).toBeDefined();
		expect(schemas?.CreateAiGatewayRequest).toBeDefined();
		expect(schemas?.AiChatCompletionsRequest).toBeDefined();
	});
});
