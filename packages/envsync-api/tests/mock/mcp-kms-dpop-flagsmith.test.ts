import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import * as grpc from "@grpc/grpc-js";

import { MockKMSClient, mintMockSessionJwt } from "../helpers/kms";
import {
	createRealKmsClientWithTransport,
	grpcStatusError,
	metadataValue as transportMetadataValue,
} from "../helpers/real-kms-transport";

import { AppError } from "@/libs/errors";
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
import { rememberOrgBootstrapSession } from "@/libs/kms/org-session";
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
const BOOTSTRAP_TOKEN = mintMockSessionJwt({
	org: ORG_ID,
	kind: "service",
	exp: Math.floor(Date.now() / 1000) + 3600,
});
const MACHINE_TOKEN = mintMockSessionJwt({
	kind: "machine",
	org: ORG_ID,
	app: SCOPE_ID,
	exp: Math.floor(Date.now() / 1000) + 3600,
});

const originalDecrypt = MockKMSClient.decrypt;
const originalDecryptWithSession = MockKMSClient.decryptWithSession;
const originalIssueMachineSession = MockKMSClient.issueMachineSession;

const realClients: Array<{ close: () => void }> = [];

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

function rpcMissing(): AppError {
	return new AppError(
		"miniKMS sidecar does not support machine session issuance.",
		503,
		"MINIKMS_MACHINE_SESSION_UNAVAILABLE",
	);
}

const previous = {
	ref: config.FLAGSMITH_SERVER_KEY_REF,
	admin: config.FLAGSMITH_ADMIN_API_KEY,
	apiUrl: config.FLAGSMITH_API_URL,
	dpopMode: config.MINIKMS_DPOP_MODE,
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
	config.MINIKMS_DPOP_MODE = previous.dpopMode;
	process.env.NODE_ENV = previous.nodeEnv;
	EditionPolicyService.clearTestOverrides();
	OrgFeatureGrantService.clearTestOverrides();
	IdentityTraitTestOverrides.resolve = null;
	EntitlementService.clearTestOverrides();
	while (realClients.length > 0) {
		realClients.pop()?.close();
	}
});

describe("MiniKmsServerKeyProvider under MINIKMS_DPOP_MODE=enforce", () => {
	test("opens FLAGSMITH_SERVER_KEY_REF via a machine session without inbound DPoP", async () => {
		config.MINIKMS_DPOP_MODE = "enforce";
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		expect(buildMinikmsCallMetadata().get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
		expect(currentInboundKmsProof()).toBeUndefined();

		const key = await new MiniKmsServerKeyProvider().getKey();
		expect(key).toBe(SERVING_KEY);
	});

	test("does not read FLAGSMITH_ADMIN_API_KEY when Decrypt fails", async () => {
		config.MINIKMS_DPOP_MODE = "enforce";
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
		config.MINIKMS_DPOP_MODE = "enforce";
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
		config.MINIKMS_DPOP_MODE = "enforce";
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
	test("user decrypt keeps bootstrap authentication and inbound proof; machine decrypt sends the machine token", async () => {
		rememberOrgBootstrapSession(ORG_ID, BOOTSTRAP_TOKEN, "serial-flagsmith");
		const transport = createRealKmsClientWithTransport(call => {
			if (call.method === "Decrypt") {
				return { plaintext: Buffer.from("tenant-secret") };
			}
			if (call.method === "IssueMachineSession") {
				return {
					session_token: MACHINE_TOKEN,
					expires_at: { seconds: String(Math.floor(Date.now() / 1000) + 3600) },
					scopes: ["vault:read"],
				};
			}
			return {};
		});
		realClients.push(transport);

		await expect(
			transport.client.decrypt(ORG_ID, "app-user", "cipher", "aad-v1", "kv"),
		).resolves.toEqual({ plaintext: "tenant-secret" });
		const userWithoutProof = transport.calls.filter(call => call.method === "Decrypt");
		expect(userWithoutProof).toHaveLength(1);
		expect(transportMetadataValue(userWithoutProof[0].metadata, "authorization")).toBe(`Bearer ${BOOTSTRAP_TOKEN}`);
		expect(userWithoutProof[0].metadata.get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
		expect(userWithoutProof[0].metadata.get(FORWARDED_ACCESS_TOKEN_METADATA_KEY)).toEqual([]);

		const proof = captureInboundKmsProof({
			dpopHeader: "dpop-proof-bytes",
			credential: "Bearer atrium-access-token",
		});
		await runWithInboundKmsProof(proof, async () => {
			await transport.client.decrypt(ORG_ID, "app-user", "cipher", "aad-v1", "kv");
			const userWithProof = transport.calls.filter(call => call.method === "Decrypt")[1];
			expect(transportMetadataValue(userWithProof.metadata, "authorization")).toBe(`Bearer ${BOOTSTRAP_TOKEN}`);
			expect(transportMetadataValue(userWithProof.metadata, FORWARDED_DPOP_METADATA_KEY)).toBe("dpop-proof-bytes");
			expect(transportMetadataValue(userWithProof.metadata, FORWARDED_ACCESS_TOKEN_METADATA_KEY)).toBe("atrium-access-token");

			await transport.client.decryptWithSession(
				ORG_ID,
				"app-user",
				"cipher",
				"aad-v1",
				"kv",
				MACHINE_TOKEN,
			);
			const machineCall = transport.calls.filter(call => call.method === "Decrypt").at(-1);
			expect(transportMetadataValue(machineCall!.metadata, "authorization")).toBe(`Bearer ${MACHINE_TOKEN}`);
			expect(machineCall!.metadata.get(FORWARDED_DPOP_METADATA_KEY)).toEqual([]);
			expect(machineCall!.metadata.get(FORWARDED_ACCESS_TOKEN_METADATA_KEY)).toEqual([]);
		});
		expect(currentInboundKmsProof()).toBeUndefined();
	});
});

describe("IssueMachineSession UNIMPLEMENTED", () => {
	test("IssueMachineSession authorization metadata is the org bootstrap token", async () => {
		rememberOrgBootstrapSession(ORG_ID, BOOTSTRAP_TOKEN, "serial-flagsmith");
		const transport = createRealKmsClientWithTransport(call => {
			if (call.method === "IssueMachineSession") {
				return {
					session_token: MACHINE_TOKEN,
					expires_at: { seconds: String(Math.floor(Date.now() / 1000) + 3600) },
					scopes: ["vault:read"],
				};
			}
			return {};
		});
		realClients.push(transport);
		const issued = await transport.client.issueMachineSession({ orgId: ORG_ID, appId: SCOPE_ID });
		expect(issued.sessionToken).toBe(MACHINE_TOKEN);
		const issueCall = transport.calls.find(call => call.method === "IssueMachineSession");
		expect(issueCall).toBeDefined();
		expect(transportMetadataValue(issueCall!.metadata, "authorization")).toBe(`Bearer ${BOOTSTRAP_TOKEN}`);
	});

	test("maps gRPC UNIMPLEMENTED from IssueMachineSession to MINIKMS_MACHINE_SESSION_UNAVAILABLE", async () => {
		rememberOrgBootstrapSession(ORG_ID, BOOTSTRAP_TOKEN, "serial-flagsmith");
		const transport = createRealKmsClientWithTransport(call => {
			if (call.method === "IssueMachineSession") {
				return grpcStatusError(grpc.status.UNIMPLEMENTED, "Method not found");
			}
			return {};
		});
		realClients.push(transport);
		try {
			await transport.client.issueMachineSession({ orgId: ORG_ID, appId: SCOPE_ID });
			throw new Error("expected AppError");
		} catch (error) {
			expect(error).toBeInstanceOf(AppError);
			expect((error as AppError).statusCode).toBe(503);
			expect((error as AppError).code).toBe("MINIKMS_MACHINE_SESSION_UNAVAILABLE");
			expect((error as AppError).message).toBe("miniKMS sidecar does not support machine session issuance.");
		}
		expect(transport.calls.some(call => call.method === "IssueMachineSession")).toBe(true);
	});
});

describe("bootstrap Decrypt fallback when the machine-session RPC is missing", () => {
	test("off + RPC missing opens the configured envelope via bootstrap Decrypt", async () => {
		config.MINIKMS_DPOP_MODE = "off";
		let decrypts = 0;
		MockKMSClient.decrypt = async (...args) => {
			decrypts += 1;
			return originalDecrypt.call(MockKMSClient, ...args);
		};
		MockKMSClient.issueMachineSession = async () => {
			throw rpcMissing();
		};
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		expect(await new MiniKmsServerKeyProvider().getKey()).toBe(SERVING_KEY);
		expect(decrypts).toBe(1);
	});

	test("monitor + RPC missing opens the configured envelope via bootstrap Decrypt", async () => {
		config.MINIKMS_DPOP_MODE = "monitor";
		MockKMSClient.issueMachineSession = async () => {
			throw rpcMissing();
		};
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		expect(await new MiniKmsServerKeyProvider().getKey()).toBe(SERVING_KEY);
	});

	test("enforce + RPC missing does not fall back to bootstrap Decrypt", async () => {
		config.MINIKMS_DPOP_MODE = "enforce";
		let decrypts = 0;
		MockKMSClient.decrypt = async (...args) => {
			decrypts += 1;
			return originalDecrypt.call(MockKMSClient, ...args);
		};
		MockKMSClient.issueMachineSession = async () => {
			throw rpcMissing();
		};
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		config.FLAGSMITH_ADMIN_API_KEY = ADMIN_KEY;
		expect(await new MiniKmsServerKeyProvider().getKey()).toBeNull();
		expect(decrypts).toBe(0);
	});

	test("other KMS errors do not fall back to bootstrap Decrypt", async () => {
		config.MINIKMS_DPOP_MODE = "off";
		let decrypts = 0;
		MockKMSClient.decrypt = async (...args) => {
			decrypts += 1;
			return originalDecrypt.call(MockKMSClient, ...args);
		};
		MockKMSClient.decryptWithSession = async () => {
			throw Object.assign(new Error("permission denied"), { code: 7 });
		};
		config.FLAGSMITH_SERVER_KEY_REF = await sealServerKey(SERVING_KEY);
		expect(await new MiniKmsServerKeyProvider().getKey()).toBeNull();
		expect(decrypts).toBe(0);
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
