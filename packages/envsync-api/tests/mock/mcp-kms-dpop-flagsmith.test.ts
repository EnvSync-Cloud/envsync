import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { MockKMSClient } from "../helpers/kms";

import {
	buildMinikmsCallMetadata,
	captureInboundKmsProof,
	currentInboundKmsProof,
	FORWARDED_ACCESS_TOKEN_METADATA_KEY,
	FORWARDED_DPOP_METADATA_KEY,
	runWithInboundKmsProof,
} from "@/libs/kms/request-proof";
import {
	decryptWithMachineSession,
	resetMachineSessionCacheForTests,
} from "@/libs/kms/machine-session";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { EntitlementService } from "@/services/entitlement.service";
import {
	FLAGSMITH_KEY_AAD,
	MiniKmsServerKeyProvider,
} from "@/services/feature-flags.client";
import { IdentityTraitTestOverrides } from "@/services/flagsmith-identity-traits";
import { HostedEntitlementService } from "@/services/hosted-entitlement";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { config } from "@/utils/env";

const apiRoot = path.resolve(import.meta.dir, "../..");
const ADMIN_KEY = "test-flagsmith-admin-key";
const SERVING_KEY = "sm2-serving-key-from-kms";
const ORG_ID = "org-flagsmith";
const SCOPE_ID = "flagsmith-server-key";

const originalDecrypt = MockKMSClient.decrypt;
const originalDecryptWithSession = MockKMSClient.decryptWithSession;
const originalIssueMachineSession = MockKMSClient.issueMachineSession;

function metadataValue(metadata: ReturnType<typeof buildMinikmsCallMetadata>, key: string): string | undefined {
	const values = metadata.get(key);
	if (values.length === 0) return undefined;
	const value = values[0];
	return typeof value === "string" ? value : Buffer.from(value).toString("utf8");
}

function startFlagsmith(options?: { identityEnabled?: boolean }) {
	const identityEnabled = options?.identityEnabled ?? true;
	let adminCalls = 0;
	let identityCalls = 0;
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			const admin = request.headers.get("authorization") === `Api-Key ${ADMIN_KEY}`;
			const envKey = request.headers.get("x-environment-key");
			if (url.pathname === "/api/v1/projects/" && admin) {
				adminCalls += 1;
				return Response.json({ results: [{ id: 1, name: "EnvSync" }] });
			}
			if (url.pathname === "/api/v1/environments/" && url.searchParams.get("project") === "1" && admin) {
				adminCalls += 1;
				return Response.json({
					results: [{ id: 2, name: "Production", api_key: SERVING_KEY, project: 1 }],
				});
			}
			if (url.pathname.endsWith("/identities/") && envKey === SERVING_KEY) {
				identityCalls += 1;
				return Response.json({
					identifier: url.searchParams.get("identifier"),
					flags: [
						{
							feature: { name: "mcp_server", type: "STANDARD" },
							enabled: identityEnabled,
							feature_state_value: null,
						},
						{
							feature: { name: "plan", type: "STANDARD" },
							enabled: true,
							feature_state_value: "plus",
						},
					],
				});
			}
			return new Response("not found", { status: 404 });
		},
	});
	return {
		url: `http://127.0.0.1:${server.port}`,
		counts: () => ({ adminCalls, identityCalls }),
		stop: () => server.stop(true),
	};
}

async function sealServerKey(plaintext: string): Promise<string> {
	const { ciphertext, keyVersionId } = await MockKMSClient.encrypt(
		ORG_ID,
		SCOPE_ID,
		plaintext,
		FLAGSMITH_KEY_AAD,
	);
	return `enc:v1:${ORG_ID}:${SCOPE_ID}:${keyVersionId}:${ciphertext}`;
}

function requireInboundDpopOnUserDecrypt(): void {
	MockKMSClient.decrypt = async (orgId, appId, ciphertext, aad, keyVersionId) => {
		const proof = currentInboundKmsProof();
		if (!proof?.dpop) {
			throw Object.assign(new Error("unauthenticated"), { code: 16 });
		}
		return originalDecrypt.call(MockKMSClient, orgId, appId, ciphertext, aad, keyVersionId);
	};
}

const previous = {
	ref: config.FLAGSMITH_SERVER_KEY_REF,
	admin: config.FLAGSMITH_ADMIN_API_KEY,
	apiUrl: config.FLAGSMITH_API_URL,
	nodeEnv: process.env.NODE_ENV,
};

afterEach(() => {
	MockKMSClient.decrypt = originalDecrypt;
	MockKMSClient.decryptWithSession = originalDecryptWithSession;
	MockKMSClient.issueMachineSession = originalIssueMachineSession;
	resetMachineSessionCacheForTests();
	config.FLAGSMITH_SERVER_KEY_REF = previous.ref;
	config.FLAGSMITH_ADMIN_API_KEY = previous.admin;
	config.FLAGSMITH_API_URL = previous.apiUrl;
	process.env.NODE_ENV = previous.nodeEnv;
	EditionPolicyService.clearTestOverrides();
	OrgFeatureGrantService.clearTestOverrides();
	IdentityTraitTestOverrides.resolve = null;
	EntitlementService.clearTestOverrides();
});

describe("MiniKmsServerKeyProvider under MINIKMS_DPOP_MODE=enforce", () => {
	test("opens FLAGSMITH_SERVER_KEY_REF via a machine session without inbound DPoP", async () => {
		requireInboundDpopOnUserDecrypt();
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		expect(buildMinikmsCallMetadata().get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
		expect(currentInboundKmsProof()).toBeUndefined();

		const key = await new MiniKmsServerKeyProvider().getKey();
		expect(key).toBe(SERVING_KEY);
		await expect(
			MockKMSClient.decrypt(ORG_ID, SCOPE_ID, "ignored", FLAGSMITH_KEY_AAD, "kv"),
		).rejects.toMatchObject({ code: 16 });
	});

	test("does not read FLAGSMITH_ADMIN_API_KEY when Decrypt fails", async () => {
		const flagsmith = startFlagsmith();
		MockKMSClient.decryptWithSession = async () => {
			throw Object.assign(new Error("permission denied"), { code: 7 });
		};
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		config.FLAGSMITH_API_URL = flagsmith.url;
		try {
			const key = await new MiniKmsServerKeyProvider().getKey();
			expect(key).toBeNull();
			expect(flagsmith.counts().adminCalls).toBe(0);
			expect(flagsmith.counts().identityCalls).toBe(0);
		} finally {
			flagsmith.stop();
		}
	});
});

describe("MCP hosted mcp_server evaluation without inbound DPoP", () => {
	test("evaluates Flagsmith through the machine session, not the admin API", async () => {
		requireInboundDpopOnUserDecrypt();
		const flagsmith = startFlagsmith();
		process.env.NODE_ENV = "production";
		EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
		IdentityTraitTestOverrides.resolve = async orgId => [
			{ trait_key: "org_id", trait_value: orgId },
			{ trait_key: "plan", trait_value: "plus" },
		];
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		config.FLAGSMITH_API_URL = flagsmith.url;
		try {
			const resolved = await HostedEntitlementService.read("org-mcp-dpop");
			expect(resolved.source).toBe("flagsmith");
			expect(resolved.features).toContain("mcp_server");
			await expect(EntitlementService.assertOrgFeature("org-mcp-dpop", "mcp_server")).resolves.toBeUndefined();
			expect(flagsmith.counts().identityCalls).toBeGreaterThan(0);
			expect(flagsmith.counts().adminCalls).toBe(0);
		} finally {
			flagsmith.stop();
		}
	});

	test("does not fall back to FLAGSMITH_ADMIN_API_KEY when the machine session decrypt fails", async () => {
		const flagsmith = startFlagsmith();
		MockKMSClient.decryptWithSession = async () => {
			throw new Error("kms decrypt failed");
		};
		process.env.NODE_ENV = "production";
		EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		config.FLAGSMITH_API_URL = flagsmith.url;
		try {
			const resolved = await HostedEntitlementService.read("org-mcp-dpop");
			expect(resolved.source).not.toBe("flagsmith");
			expect(flagsmith.counts().adminCalls).toBe(0);
			expect(flagsmith.counts().identityCalls).toBe(0);
		} finally {
			flagsmith.stop();
		}
	});
});

describe("user-scoped Decrypt still enforces DPoP", () => {
	test("user decrypt fails without a proof and succeeds with one; machine decrypt does not need a proof", async () => {
		requireInboundDpopOnUserDecrypt();
		const sealed = await MockKMSClient.encrypt(ORG_ID, "app-user", "tenant-secret", "aad-v1");
		await expect(
			MockKMSClient.decrypt(ORG_ID, "app-user", sealed.ciphertext, "aad-v1", sealed.keyVersionId),
		).rejects.toMatchObject({ code: 16 });

		const proof = captureInboundKmsProof({
			dpopHeader: "dpop-proof-bytes",
			credential: "Bearer atrium-access-token",
		});
		await runWithInboundKmsProof(proof, async () => {
			const opened = await MockKMSClient.decrypt(
				ORG_ID,
				"app-user",
				sealed.ciphertext,
				"aad-v1",
				sealed.keyVersionId,
			);
			expect(opened.plaintext).toBe("tenant-secret");
		});

		const machine = await decryptWithMachineSession(
			ORG_ID,
			"app-user",
			sealed.ciphertext,
			"aad-v1",
			sealed.keyVersionId,
		);
		expect(machine.plaintext).toBe("tenant-secret");
		expect(currentInboundKmsProof()).toBeUndefined();
	});
});

describe("MCP inbound KMS proof", () => {
	test("POST /mcp does not wrap rpc in a no-op inbound proof", () => {
		const route = readFileSync(path.join(apiRoot, "src/routes/mcp.route.ts"), "utf8");
		expect(route).toContain("McpController.rpc");
		expect(route).not.toContain("captureInboundKmsProof");
		expect(route).not.toContain("runWithInboundKmsProof");
		expect(route).not.toContain("credential: null");

		const provider = readFileSync(path.join(apiRoot, "src/services/feature-flags.client.ts"), "utf8");
		expect(provider).toContain("decryptWithMachineSession");
		expect(provider).not.toContain("FLAGSMITH_ADMIN_API_KEY");
		expect(provider).not.toContain("discoverServingEnvironmentApiKey");

		const adminContext = readFileSync(path.join(apiRoot, "src/services/flagsmith-admin-context.ts"), "utf8");
		expect(adminContext).not.toContain("discoverServingEnvironmentApiKey");
	});

	test("an MCP bearer is never forwarded as the miniKMS access token", () => {
		const mcpProof = captureInboundKmsProof({
			dpopHeader: undefined,
			credential: null,
		});
		expect(mcpProof.accessToken).toBeNull();
		expect(mcpProof.dpop).toBeNull();
		runWithInboundKmsProof(mcpProof, () => {
			const metadata = buildMinikmsCallMetadata("machine-session-token");
			expect(metadata.get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
			expect(metadata.get(FORWARDED_ACCESS_TOKEN_METADATA_KEY)).toEqual([]);
			expect(metadataValue(metadata, "authorization")).toBe("Bearer machine-session-token");
			expect(Object.keys(metadata.getMap()).filter(key => /mode|skip/i.test(key))).toEqual([]);
		});
	});
});

describe("machine session decrypt errors stay explicit", () => {
	test("decryptWithMachineSession surfaces the KMS error; getKey fail-softs without the admin API", async () => {
		const flagsmith = startFlagsmith();
		const sealed = await MockKMSClient.encrypt(ORG_ID, SCOPE_ID, SERVING_KEY, FLAGSMITH_KEY_AAD);
		MockKMSClient.decryptWithSession = async () => {
			throw new Error("ciphertext is corrupt");
		};
		config.FLAGSMITH_SERVER_KEY_REF = `enc:v1:${ORG_ID}:${SCOPE_ID}:${sealed.keyVersionId}:${sealed.ciphertext}`;
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		config.FLAGSMITH_API_URL = flagsmith.url;
		try {
			await expect(
				decryptWithMachineSession(ORG_ID, SCOPE_ID, sealed.ciphertext, FLAGSMITH_KEY_AAD, sealed.keyVersionId),
			).rejects.toThrow("ciphertext is corrupt");
			expect(await new MiniKmsServerKeyProvider().getKey()).toBeNull();
			expect(flagsmith.counts().adminCalls).toBe(0);
		} finally {
			flagsmith.stop();
		}
	});
});
