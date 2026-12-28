/**
 * Token Vault alias with an Atrium MCP access token (DEV-186).
 *
 * Covers the rejection and fall-through paths of token-vault-alias.ts and the
 * resources / unknown-method / unknown-tool paths of token-vault.mcp.ts on the
 * legacy `/token_vault` and `/token_vault/mcp` mounts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { Hono } from "hono";
import { exportJWK, generateKeyPair, SignJWT, type JWK, type JWTPayload } from "jose";

import { createMcpApp } from "@/app/mcp";
import { isUniqueViolation } from "@/helpers/postgres";
import {
	resetAtriumMcpAccessTokenForTests,
	setAtriumMcpAccessTokenForTests,
} from "@/services/mcp/atrium-access-token";
import { tryAtriumTokenVaultAlias } from "@/services/mcp/token-vault-alias";
import { OrgService } from "@/services/org.service";
import {
	TOKEN_VAULT_RESOURCE_TEXT,
	TOKEN_VAULT_RESOURCE_URI,
} from "@/services/token-vault.contract";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";
import { config } from "@/utils/env";

import { getDB, seedOrg } from "../helpers/db";

const ISSUER = "https://auth.envsync.cloud";
const AUDIENCE = "https://mcp.envsync.cloud";
const VAULT_PATHS = ["/token_vault", "/token_vault/mcp"] as const;

const JWT_SHAPE = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/;
const CREDENTIAL_SHAPE = /(?:password|passwd|secret|api[_-]?key|credential)\s*[:=]\s*\S+/i;

type RpcBody = {
	id?: unknown;
	code?: string;
	error?: string | { code?: number; message?: string };
	result?: {
		tools?: Array<{ name?: string }>;
		resources?: Array<{ uri?: string; name?: string }>;
		contents?: Array<{ uri?: string; text?: string }>;
		isError?: boolean;
		message?: string;
	};
};

const previousConfig = {
	issuer: config.ATRIUM_ISSUER,
	base: config.MCP_PUBLIC_BASE_URL,
	path: config.MCP_RESOURCE_PATH,
	claim: config.MCP_ATRIUM_ORG_CLAIM,
};

let rsaPrivate: CryptoKey;
let rsaPublicJwk: JWK;
let jwksUrl = "";
let server: ReturnType<typeof Bun.serve>;
let app: Awaited<ReturnType<typeof createMcpApp>>;
let autoBindClientId = true;
let autoApproveAtriumClient = true;

async function signAccessToken(claims: Record<string, unknown>, sub: string) {
	const now = Math.floor(Date.now() / 1000);
	const next = { ...claims };
	if (autoBindClientId && next.client_id == null && next.azp == null) {
		next.client_id = `test-client-${sub}`;
	}
	return new SignJWT(next as JWTPayload)
		.setProtectedHeader({ alg: "RS256", kid: "kid-a", typ: "at+jwt" })
		.setIssuer(ISSUER)
		.setAudience(AUDIENCE)
		.setSubject(sub)
		.setIssuedAt(now)
		.setExpirationTime(now + 600)
		.sign(rsaPrivate);
}

function oauthClientIdFromAccessToken(token: string): string | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
		for (const key of ["client_id", "azp"] as const) {
			const value = payload[key];
			if (typeof value === "string" && value.trim()) return value.trim();
		}
		return null;
	} catch {
		return null;
	}
}

function claimFromAccessToken(token: string): string | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
		const value = payload.org_id;
		return typeof value === "string" && value.trim() ? value.trim() : null;
	} catch {
		return null;
	}
}

async function ensureApprovedAtriumClient(token: string) {
	if (!autoApproveAtriumClient) return;
	const clientId = oauthClientIdFromAccessToken(token);
	if (!clientId) return;
	const claim = claimFromAccessToken(token);
	if (!claim) return;
	const db = await getDB();
	const linked = await db
		.selectFrom("atrium_org_link")
		.select(["org_id", "status"])
		.where("atrium_org_id", "=", claim)
		.executeTakeFirst();
	const orgId = linked?.status === "linked" ? linked.org_id : null;
	if (!orgId) return;
	const existing = await db
		.selectFrom("mcp_agent_client")
		.select(["id", "approval_status"])
		.where("org_id", "=", orgId)
		.where("atrium_client_id", "=", clientId)
		.executeTakeFirst();
	const now = new Date();
	if (existing) {
		if (existing.approval_status !== "approved") {
			await db
				.updateTable("mcp_agent_client")
				.set({ approval_status: "approved", approved_at: now, updated_at: now, revoked_at: null })
				.where("id", "=", existing.id)
				.execute();
		}
		return;
	}
	try {
		await db
			.insertInto("mcp_agent_client")
			.values({
				id: randomUUID(),
				org_id: orgId,
				client_id: `agent_${randomUUID().replaceAll("-", "")}`,
				client_name: clientId.slice(0, 80),
				synced_client_name: clientId.slice(0, 80),
				secret_hash: randomUUID(),
				approval_status: "approved",
				approved_at: now,
				revoked_at: null,
				created_at: now,
				updated_at: now,
				atrium_client_id: clientId,
			})
			.execute();
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
		await db
			.updateTable("mcp_agent_client")
			.set({ approval_status: "approved", approved_at: now, updated_at: now, revoked_at: null })
			.where("org_id", "=", orgId)
			.where("atrium_client_id", "=", clientId)
			.execute();
	}
}

async function postVault(
	path: (typeof VAULT_PATHS)[number],
	token: string | null,
	body: Record<string, unknown>,
	headers?: Record<string, string>,
) {
	if (token) await ensureApprovedAtriumClient(token);
	const response = await app.request(`https://mcp.envsync.cloud${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(token ? { authorization: `Bearer ${token}` } : {}),
			...headers,
		},
		body: JSON.stringify(body),
	});
	const json = (await response.json().catch(() => null)) as RpcBody | null;
	return {
		status: response.status,
		json,
		wwwAuthenticate: response.headers.get("WWW-Authenticate"),
	};
}

function toolBody(name: string, args: Record<string, unknown> = {}) {
	return { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
}

function toolsListBody() {
	return { jsonrpc: "2.0", id: 1, method: "tools/list" };
}

async function linkAliasOrg(orgId: string) {
	const db = await getDB();
	const now = new Date();
	await db
		.insertInto("atrium_org_link")
		.values({
			org_id: orgId,
			atrium_org_id: orgId,
			status: "linked",
			attempt_count: 0,
			last_error: null,
			last_attempt_at: null,
			next_attempt_at: null,
			pushed_name: null,
			pushed_slug: null,
			created_at: now,
			updated_at: now,
		})
		.execute();
}

async function addAliasMember(orgId: string, authServiceId: string, roleId: string, isActive: boolean) {
	const db = await getDB();
	await db
		.insertInto("users")
		.values({
			id: randomUUID(),
			email: `alias-${authServiceId}@test.local`,
			org_id: orgId,
			role_id: roleId,
			auth_service_id: authServiceId,
			full_name: "Alias fixture",
			is_active: isActive,
			created_at: new Date(),
			updated_at: new Date(),
		})
		.execute();
}

/** Linked tenant with a token subject whose membership is active, inactive, or absent. */
async function seedAliasOrg(
	orgName: string,
	sub: string,
	member: "active" | "inactive" | "absent",
): Promise<{ claim: string; sub: string }> {
	const seed = await seedOrg({ orgName });
	await linkAliasOrg(seed.org.id);
	if (member !== "absent") {
		await addAliasMember(seed.org.id, sub, seed.roles.viewer.id, member === "active");
	}
	return { claim: seed.org.id, sub };
}

async function setVaultEnabled(orgId: string, enabled: boolean) {
	const org = await OrgService.getOrg(orgId);
	const metadata: Record<string, unknown> = { ...(org.metadata ?? {}) };
	metadata.token_vault_enabled = enabled;
	await OrgService.updateOrg(orgId, { metadata });
}

describe.serial("token vault alias", () => {
	beforeAll(async () => {
		const rsa = await generateKeyPair("RS256", { extractable: true });
		rsaPrivate = rsa.privateKey;
		rsaPublicJwk = await exportJWK(rsa.publicKey);
		rsaPublicJwk.kid = "kid-a";
		rsaPublicJwk.alg = "RS256";
		rsaPublicJwk.use = "sig";

		server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			fetch() {
				return Response.json({ keys: [rsaPublicJwk] });
			},
		});
		jwksUrl = `http://127.0.0.1:${server.port}/oidc/jwks`;
		app = await createMcpApp();
	});

	beforeEach(() => {
		config.ATRIUM_ISSUER = ISSUER;
		config.MCP_PUBLIC_BASE_URL = AUDIENCE;
		config.MCP_RESOURCE_PATH = "/";
		config.MCP_ATRIUM_ORG_CLAIM = "org_id";
		autoBindClientId = true;
		autoApproveAtriumClient = true;
		resetAtriumMcpAccessTokenForTests();
		setAtriumMcpAccessTokenForTests({ jwksUrl });
	});

	afterAll(() => {
		server.stop(true);
		resetAtriumMcpAccessTokenForTests();
		config.ATRIUM_ISSUER = previousConfig.issuer;
		config.MCP_PUBLIC_BASE_URL = previousConfig.base;
		config.MCP_RESOURCE_PATH = previousConfig.path;
		config.MCP_ATRIUM_ORG_CLAIM = previousConfig.claim;
	});

	test("alias refuses a missing client_id and a pending Atrium client", async () => {
		const org = await seedAliasOrg("Alias Consent Org", "alias-consent-1", "active");
		autoBindClientId = false;
		const missing = await signAccessToken({ org_id: org.claim }, org.sub);
		const denied = await postVault("/token_vault", missing, toolsListBody());
		expect(denied.status).toBe(400);
		expect(denied.json?.code).toBe("MCP_AUTHOR_CLIENT_REQUIRED");

		autoBindClientId = true;
		autoApproveAtriumClient = false;
		const pending = await signAccessToken(
			{ org_id: org.claim, client_id: `pending-${randomUUID()}` },
			org.sub,
		);
		const blocked = await postVault("/token_vault", pending, toolsListBody());
		expect(blocked.status).toBe(403);
		expect(blocked.json?.code).toBe("AGENT_NOT_APPROVED");
	});

	test("alias rejects unlinked inactive and non-member", async () => {
		const unlinked = await signAccessToken({ org_id: randomUUID() }, "alias-unlinked-1");
		const inactiveOrg = await seedAliasOrg("Alias Inactive Org", "alias-inactive-1", "inactive");
		const inactive = await signAccessToken({ org_id: inactiveOrg.claim }, inactiveOrg.sub);
		const absentOrg = await seedAliasOrg("Alias Absent Org", "alias-absent-1", "absent");
		const absent = await signAccessToken({ org_id: absentOrg.claim }, absentOrg.sub);

		for (const path of VAULT_PATHS) {
			const dropped = await postVault(path, unlinked, toolsListBody());
			expect(dropped.status).toBe(403);
			expect(dropped.json?.code).toBe("MCP_ORG_UNLINKED");

			const turnedOff = await postVault(path, inactive, toolsListBody());
			expect(turnedOff.status).toBe(403);
			expect(turnedOff.json?.code).toBe("MCP_MEMBER_INACTIVE");

			const outsider = await postVault(path, absent, toolsListBody());
			expect(outsider.status).toBe(403);
			expect(outsider.json?.code).toBe("MCP_NOT_A_MEMBER");
		}
	});

	test("alias scope and disabled vault", async () => {
		const org = await seedAliasOrg("Alias Scope Org", "alias-scope-1", "active");
		const without = await signAccessToken({ org_id: org.claim }, org.sub);
		const withScope = await signAccessToken(
			{ org_id: org.claim, scope: "openid profile token_vault" },
			org.sub,
		);

		const previousVault = process.env.TOKEN_VAULT;
		process.env.TOKEN_VAULT = "off";
		try {
			// tools/list and tools/call without token_vault never reach the vault.
			const vaultCalls: string[] = [];
			const originalReadFlags = TokenVaultService.readFlags;
			const originalAssertPrincipal = TokenVaultService.assertPrincipal;
			TokenVaultService.readFlags = async (orgId: string) => {
				vaultCalls.push("readFlags");
				return originalReadFlags.call(TokenVaultService, orgId);
			};
			TokenVaultService.assertPrincipal = async (caller: TokenVaultCaller) => {
				vaultCalls.push("assertPrincipal");
				return originalAssertPrincipal.call(TokenVaultService, caller);
			};
			try {
				for (const path of VAULT_PATHS) {
					for (const body of [toolsListBody(), toolBody("token_vault_list")]) {
						const denied = await postVault(path, without, body);
						expect(denied.status).toBe(403);
						expect(denied.json?.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
						const header = denied.wwwAuthenticate ?? "";
						expect(header).toContain('error="insufficient_scope"');
						expect(header).toContain('scope="token_vault"');
					}
				}
				expect(vaultCalls).toEqual([]);
			} finally {
				TokenVaultService.readFlags = originalReadFlags;
				TokenVaultService.assertPrincipal = originalAssertPrincipal;
			}

			// With the scope and the vault disabled the tools stay hidden.
			for (const path of VAULT_PATHS) {
				const shown = await postVault(path, withScope, toolsListBody());
				expect(shown.status).toBe(200);
				expect(shown.json?.result?.tools).toEqual([]);

				const called = await postVault(path, withScope, toolBody("token_vault_list"));
				expect(called.status).toBe(403);
				expect(called.json?.code).toBe("TOKEN_VAULT_DISABLED");
			}

			// An id that is not a string or number is answered with a null id.
			const oddId = await postVault("/token_vault", withScope, {
				jsonrpc: "2.0",
				id: { odd: true },
				method: "tools/list",
			});
			expect(oddId.status).toBe(200);
			expect(oddId.json?.id).toBe(null);
			expect(oddId.json?.result?.tools).toEqual([]);
		} finally {
			if (previousVault === undefined) delete process.env.TOKEN_VAULT;
			else process.env.TOKEN_VAULT = previousVault;
		}
	});

	test("alias rejects a foreign org header", async () => {
		const org = await seedAliasOrg("Alias Foreign Org", "alias-foreign-1", "active");
		const token = await signAccessToken({ org_id: org.claim }, org.sub);

		const byHeader = await postVault(
			"/token_vault",
			token,
			toolsListBody(),
			{ "X-EnvSync-Org-Id": randomUUID() },
		);
		expect(byHeader.status).toBe(403);
		expect(byHeader.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const noMethod = await postVault("/token_vault", token, { jsonrpc: "2.0", id: 2 });
		expect(noMethod.status).toBe(400);
		expect(noMethod.json?.code).toBe("VALIDATION_ERROR");
	});

	test("alias rejects a body with no method with 400", async () => {
		const org = await seedAliasOrg("Alias Missing Method Org", "alias-nomethod-1", "active");
		const token = await signAccessToken({ org_id: org.claim }, org.sub);

		for (const path of VAULT_PATHS) {
			const missing = await postVault(path, token, { jsonrpc: "2.0", id: 1 });
			expect(missing.status).toBe(400);
			expect(missing.json?.code).toBe("VALIDATION_ERROR");
			expect(missing.json?.error).toBe("A method is required.");
		}
	});

	test("token vault resources and unknown tool", async () => {
		const org = await seedAliasOrg("Alias Resources Org", "alias-resources-1", "active");
		await setVaultEnabled(org.claim, true);
		const without = await signAccessToken({ org_id: org.claim }, org.sub);
		const withScope = await signAccessToken(
			{ org_id: org.claim, scope: "openid profile token_vault" },
			org.sub,
		);

		const previousVault = process.env.TOKEN_VAULT;
		process.env.TOKEN_VAULT = "on";
		try {
			// A method that is not tools/* does not need token_vault.
			const listed = await postVault("/token_vault", without, {
				jsonrpc: "2.0",
				id: 1,
				method: "resources/list",
			});
			expect(listed.status).toBe(200);
			const resources = listed.json?.result?.resources ?? [];
			expect(resources).toHaveLength(1);
			expect(resources[0]?.uri).toBe(TOKEN_VAULT_RESOURCE_URI);
			expect(JSON.stringify(listed.json ?? null)).not.toMatch(JWT_SHAPE);

			const read = await postVault("/token_vault", without, {
				jsonrpc: "2.0",
				id: 2,
				method: "resources/read",
				params: { uri: TOKEN_VAULT_RESOURCE_URI },
			});
			expect(read.status).toBe(200);
			const contents = read.json?.result?.contents ?? [];
			expect(contents[0]?.uri).toBe(TOKEN_VAULT_RESOURCE_URI);
			const text = contents[0]?.text ?? "";
			expect(text).toBe(TOKEN_VAULT_RESOURCE_TEXT);
			expect(text).toContain("token_vault_exec");
			expect(text).toContain("envsync broker --access");
			expect(text).not.toContain("envsync token-vault exec");
			expect(text).not.toMatch(JWT_SHAPE);
			expect(text).not.toContain("Bearer ");
			expect(text).not.toMatch(CREDENTIAL_SHAPE);

			const defaulted = await postVault("/token_vault", without, {
				jsonrpc: "2.0",
				id: 3,
				method: "resources/read",
			});
			expect(defaulted.json?.result?.contents?.[0]?.uri).toBe(TOKEN_VAULT_RESOURCE_URI);

			// An id that is not a string or number is answered with a null id.
			const oddId = await postVault("/token_vault", without, {
				jsonrpc: "2.0",
				id: { odd: true },
				method: "resources/list",
			});
			expect(oddId.status).toBe(200);
			expect(oddId.json?.id).toBe(null);
			expect(oddId.json?.result?.resources).toHaveLength(1);

			const unknownResource = await postVault("/token_vault", without, {
				jsonrpc: "2.0",
				id: 4,
				method: "resources/read",
				params: { uri: "envsync://token-vault/other" },
			});
			expect(unknownResource.status).toBe(200);
			expect(unknownResource.json?.result?.isError).toBe(true);
			expect(unknownResource.json?.result?.contents).toEqual([]);

			const unknownMethod = await postVault("/token_vault", without, {
				jsonrpc: "2.0",
				id: 5,
				method: "vault/unknown",
			});
			expect(unknownMethod.status).toBe(200);
			const rpcError =
				typeof unknownMethod.json?.error === "object" ? unknownMethod.json?.error : null;
			expect(rpcError?.code).toBe(-32601);
			expect(rpcError?.message).toBe("Method not found");

			const unknownTool = await postVault("/token_vault", withScope, toolBody("token_vault_unknown"));
			expect(unknownTool.status).toBe(422);
			expect(unknownTool.json?.code).toBe("TOKEN_VAULT_UNKNOWN_TOOL");
			expect(unknownTool.json?.error).toBe("Unknown token vault tool.");
			expect(JSON.stringify(unknownTool.json ?? null)).not.toMatch(JWT_SHAPE);
			expect(JSON.stringify(unknownTool.json ?? null)).not.toMatch(CREDENTIAL_SHAPE);
		} finally {
			if (previousVault === undefined) delete process.env.TOKEN_VAULT;
			else process.env.TOKEN_VAULT = previousVault;
		}
	});

	test("non-JWT bearer still falls through", async () => {
		const probe = new Hono();
		probe.all("*", async c => {
			const handled = await tryAtriumTokenVaultAlias(c);
			if (handled) return handled;
			return c.json({ fell_through: true }, 200);
		});
		const call = (method: string, token?: string) =>
			probe.request("https://mcp.envsync.cloud/token_vault", {
				method,
				headers: {
					"content-type": "application/json",
					...(token ? { authorization: `Bearer ${token}` } : {}),
				},
				body: JSON.stringify(toolsListBody()),
			});

		for (const opaque of ["opaque-session-value", "a.b", "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0."]) {
			const res = await call("POST", opaque);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ fell_through: true });
		}

		const missing = await call("POST");
		expect(missing.status).toBe(200);
		const wrongMethod = await call("GET", "opaque-session-value");
		expect(wrongMethod.status).toBe(200);

		// A verified Atrium token is handled by the alias instead.
		const org = await seedAliasOrg("Alias Fallthrough Org", "alias-fallthrough-1", "active");
		const token = await signAccessToken({ org_id: org.claim }, org.sub);
		await ensureApprovedAtriumClient(token);
		const handled = await call("POST", token);
		expect(handled.status).toBe(403);
		expect((await handled.json() as RpcBody).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
	});
});
