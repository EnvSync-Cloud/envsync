import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";

import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

import { createMcpApp } from "@/app/mcp";
import { resetAtriumManagementTokenForTests } from "@/helpers/atrium-management";
import { AgentClientService } from "@/services/mcp/agent-client.service";
import { MCP_TOOL_NAMES } from "@/services/mcp/mcp-tool.service";
import { MCP_OAUTH_SCOPES } from "@/services/mcp/mcp-scopes";
import { OrgService } from "@/services/org.service";
import { tokenVaultExecEnabled } from "@/services/token-vault.contract";
import { TOKEN_VAULT_TOOL_NAMES, tokenVaultListedTools } from "@/services/token-vault.mcp";
import {
	resetAtriumMcpAccessTokenForTests,
	setAtriumMcpAccessTokenForTests,
	verifyAtriumMcpAccessToken,
} from "@/services/mcp/atrium-access-token";
import {
	ATRIUM_REGISTERED_NAME_TTL_MS,
	resetAtriumRegisteredNameForTests,
	setAtriumRegisteredNameForTests,
} from "@/services/mcp/atrium-registered-client";
import { config } from "@/utils/env";

import { isUniqueViolation } from "@/helpers/postgres";

import { generateKeyPair as generateVaultKeyPair } from "@/helpers/key-store";
import { SecretStorePiTService } from "@/services/secret_store_pit.service";
import { getDB, seedApp, seedEnvType, seedOrg } from "../helpers/db";
import { MockFGAClient, setupUserOrgTuples } from "../helpers/fga";
import { resetVaultStore } from "../helpers/kms";
import { testRequest } from "../helpers/request";

const ISSUER = "https://auth.envsync.cloud";
const AUDIENCE = "https://mcp.envsync.cloud";
const COOLDOWN_MS = 30_000;
const FAILURE_BACKOFF_MS = 5_000;

type RpcBody = {
	code?: string;
	error?: string;
	result?: {
		content?: Array<{ type?: string; text?: string }>;
		structuredContent?: {
			projects?: Array<{ name?: string }>;
			items?: Array<{ name?: string }>;
			status?: string;
			change_request_id?: string;
		};
		protocolVersion?: string;
		serverInfo?: { name?: string; version?: string };
		tools?: Array<
			| string
			| {
					name?: string;
					inputSchema?: { type?: string; properties?: Record<string, unknown>; required?: string[] };
			  }
		>;
		resources?: unknown[];
		prompts?: unknown[];
	};
};

type Outbound = { url: string; authorization: string | null; body: string };

const previousConfig = {
	issuer: config.ATRIUM_ISSUER,
	base: config.MCP_PUBLIC_BASE_URL,
	path: config.MCP_RESOURCE_PATH,
	claim: config.MCP_ATRIUM_ORG_CLAIM,
};

let clock = Date.now();
let keys: JWK[] = [];
let hits: Array<{ authorization: string | null }> = [];
let outbound: Outbound[] = [];
let jwksUrl = "";
let jwksHold: Promise<void> | null = null;
let releaseJwksHold: (() => void) | null = null;
/** 200 serves the key set. A number is that HTTP status. `"invalid"` is not a JWKS document. */
let jwksMode: "ok" | "invalid" | number = "ok";
type ClientLookup =
	| { kind: "absent" }
	| { kind: "json"; body: unknown }
	| { kind: "status"; status: number }
	| { kind: "hang" };
let clientLookup: ClientLookup = { kind: "absent" };
let app: Awaited<ReturnType<typeof createMcpApp>>;
let server: ReturnType<typeof Bun.serve>;
let rsaPrivate: CryptoKey;
let rsaPublicJwk: JWK;
let ecPrivate: CryptoKey;
let ecPublicJwk: JWK;
let otherPrivate: CryptoKey;
/** Existing fixtures use the claim as the tenant id. Production does not. */
let autoBindClaims = true;
/** Insert a fixture membership for the token subject when the claim is linked. */
let autoBindMembers = true;
/** Default a client_id claim so JWT RPC can bind mcp_agent_client. */
let autoBindClientId = true;
/** Pre-approve the bound Atrium client so success paths reach tools. */
let autoApproveAtriumClient = true;

const originalFetch = globalThis.fetch.bind(globalThis);

function requestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

function assertTokenNotForwarded(token: string) {
	for (const call of outbound) {
		const header = call.authorization ?? "";
		if (header.includes(token) || call.body.includes(token) || call.url.includes(token)) {
			throw new Error("outbound request forwarded the MCP access token");
		}
	}
	for (const hit of hits) {
		if ((hit.authorization ?? "").includes(token)) {
			throw new Error("JWKS request forwarded the MCP access token");
		}
	}
}

function assertBodyOmitsToken(body: unknown, token: string) {
	if (JSON.stringify(body ?? null).includes(token)) {
		throw new Error("response included the MCP access token");
	}
}

async function signAccessToken(input: {
	privateKey?: CryptoKey;
	kid?: string;
	alg?: "RS256" | "ES256" | "HS256";
	claims?: Record<string, unknown>;
	issuer?: string;
	audience?: string;
	sub?: string;
	iat?: number;
	exp?: number;
	nbf?: number;
	hmacSecret?: Uint8Array;
	/** `null` omits the header. A string sets it. The default is `at+jwt`. */
	typ?: string | null;
}) {
	const iat = input.iat ?? Math.floor(clock / 1000);
	const header: { alg: "RS256" | "ES256" | "HS256"; kid: string; typ?: string } = {
		alg: input.alg ?? "RS256",
		kid: input.kid ?? "kid-a",
	};
	if (input.typ !== null) header.typ = input.typ ?? "at+jwt";
	const claims = { ...(input.claims ?? { org_id: randomUUID() }) };
	if (autoBindClientId && claims.client_id == null && claims.azp == null) {
		claims.client_id = `test-client-${input.sub ?? "atrium-user"}`;
	}
	const jwt = new SignJWT(claims)
		.setProtectedHeader(header)
		.setIssuer(input.issuer ?? ISSUER)
		.setAudience(input.audience ?? AUDIENCE)
		.setSubject(input.sub ?? "atrium-user")
		.setIssuedAt(iat)
		.setExpirationTime(input.exp ?? iat + 600);
	if (input.nbf !== undefined) jwt.setNotBefore(input.nbf);
	const key = input.alg === "HS256" ? input.hmacSecret : (input.privateKey ?? rsaPrivate);
	if (!key) throw new Error("missing signing key");
	return jwt.sign(key);
}

function claimFromAccessToken(token: string): string | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
		const value = payload[config.MCP_ATRIUM_ORG_CLAIM];
		if (typeof value !== "string") return null;
		const id = value.trim();
		if (!/^[A-Za-z0-9_.:@-]{1,128}$/.test(id)) return null;
		return id;
	} catch {
		return null;
	}
}

function payloadFromAccessToken(token: string): Record<string, unknown> | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
	} catch {
		return null;
	}
}

function oauthClientIdFromAccessToken(token: string): string | null {
	const payload = payloadFromAccessToken(token);
	if (!payload) return null;
	for (const key of ["client_id", "azp"] as const) {
		const value = payload[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return null;
}

function oauthClientNameFromAccessToken(token: string): string | null {
	const payload = payloadFromAccessToken(token);
	const value = payload?.client_name;
	if (typeof value !== "string") return null;
	const name = value.trim();
	if (!name) return null;
	return name.length > 100 ? name.slice(0, 100) : name;
}

function subjectFromAccessToken(token: string): string | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
		if (typeof payload.sub !== "string") return null;
		const id = payload.sub.trim();
		if (!/^[A-Za-z0-9_.:@-]{1,128}$/.test(id)) return null;
		return id;
	} catch {
		return null;
	}
}

async function ensureFixtureMember(orgId: string, authServiceId: string) {
	const db = await getDB();
	const existing = await db
		.selectFrom("users")
		.select(["id"])
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.executeTakeFirst();
	if (existing) return;

	const roleId = await ensureFixtureRole(orgId);
	const userId = randomUUID();
	const now = new Date();
	try {
		await db
			.insertInto("users")
			.values({
				id: userId,
				email: `mcp-${userId.slice(0, 12)}`,
				org_id: orgId,
				role_id: roleId,
				auth_service_id: authServiceId,
				full_name: "MCP fixture",
				is_active: true,
				created_at: now,
				updated_at: now,
			})
			.execute();
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
	}
}

async function ensureFixtureRole(orgId: string): Promise<string> {
	const db = await getDB();
	const existingRole = await db
		.selectFrom("org_role")
		.select(["id"])
		.where("org_id", "=", orgId)
		.executeTakeFirst();
	if (existingRole) return existingRole.id;

	const org = await db.selectFrom("orgs").select(["id"]).where("id", "=", orgId).executeTakeFirst();
	if (!org) {
		const now = new Date();
		try {
			await db
				.insertInto("orgs")
				.values({
					id: orgId,
					name: "MCP fixture",
					slug: `mcp${orgId.replace(/[^a-z0-9]/gi, "").slice(0, 24)}`,
					metadata: {},
					created_at: now,
					updated_at: now,
				})
				.execute();
		} catch (error) {
			if (!isUniqueViolation(error)) throw error;
		}
	}

	const roleId = randomUUID();
	const now = new Date();
	try {
		await db
			.insertInto("org_role")
			.values({
				id: roleId,
				org_id: orgId,
				name: "MCP fixture",
				can_edit: false,
				can_view: true,
				have_api_access: false,
				have_billing_options: false,
				have_webhook_access: false,
				have_gpg_access: false,
				have_cert_access: false,
				have_audit_access: false,
				can_manage_agent_dcr: false,
				is_admin: false,
				is_master: false,
				toggle_token_vault: false,
				configure_token_vault: false,
				color: "#3357FF",
				created_at: now,
				updated_at: now,
			})
			.execute();
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
	}
	const role = await db
		.selectFrom("org_role")
		.select(["id"])
		.where("org_id", "=", orgId)
		.executeTakeFirst();
	if (!role) throw new Error("fixture role missing");
	return role.id;
}

/**
 * Test-only identity link. Production resolves the claim through atrium_org_link
 * and has no equality fallback. A row already stored for the claim is left as it is,
 * including a pending row with no Atrium id.
 * When the row is linked, an active fixture membership is inserted for the token
 * subject if that subject has no row yet. An existing row is not reactivated.
 */
async function bindClaimIdentityForTests(token: string) {
	if (!autoBindClaims) return;
	const claim = claimFromAccessToken(token);
	if (!claim) return;
	const db = await getDB();
	const byAtrium = await db
		.selectFrom("atrium_org_link")
		.select(["org_id", "status"])
		.where("atrium_org_id", "=", claim)
		.executeTakeFirst();
	if (byAtrium) {
		if (autoBindMembers && byAtrium.status === "linked") {
			const sub = subjectFromAccessToken(token);
			if (sub) await ensureFixtureMember(byAtrium.org_id, sub);
		}
		await ensureApprovedAtriumClient(token);
		return;
	}
	const byOrg = await db
		.selectFrom("atrium_org_link")
		.select(["org_id", "status", "atrium_org_id"])
		.where("org_id", "=", claim)
		.executeTakeFirst();
	if (byOrg) {
		if (autoBindMembers && byOrg.status === "linked" && byOrg.atrium_org_id) {
			const sub = subjectFromAccessToken(token);
			if (sub) await ensureFixtureMember(byOrg.org_id, sub);
		}
		await ensureApprovedAtriumClient(token);
		return;
	}
	const now = new Date();
	try {
		await db
			.insertInto("atrium_org_link")
			.values({
				org_id: claim,
				atrium_org_id: claim,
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
	} catch (error) {
		const row = await db
			.selectFrom("atrium_org_link")
			.select("org_id")
			.where("org_id", "=", claim)
			.executeTakeFirst();
		if (!row) throw error;
	}
	if (autoBindMembers) {
		const sub = subjectFromAccessToken(token);
		if (sub) await ensureFixtureMember(claim, sub);
	}
	await ensureApprovedAtriumClient(token);
}

async function ensureApprovedAtriumClient(token: string) {
	if (!autoApproveAtriumClient) return;
	const clientId = oauthClientIdFromAccessToken(token);
	if (!clientId) return;
	const claim = claimFromAccessToken(token);
	if (!claim) return;
	const db = await getDB();
	const byAtrium = await db
		.selectFrom("atrium_org_link")
		.select(["org_id", "status"])
		.where("atrium_org_id", "=", claim)
		.executeTakeFirst();
	const orgId =
		byAtrium?.status === "linked"
			? byAtrium.org_id
			: (
					await db
						.selectFrom("atrium_org_link")
						.select(["org_id", "status"])
						.where("org_id", "=", claim)
						.executeTakeFirst()
				)?.status === "linked"
				? claim
				: null;
	if (!orgId) return;
	const existing = await db
		.selectFrom("mcp_agent_client")
		.select(["id", "approval_status"])
		.where("org_id", "=", orgId)
		.where("atrium_client_id", "=", clientId)
		.executeTakeFirst();
	const now = new Date();
	if (existing) {
		if (existing.approval_status === "revoked" || existing.approval_status === "approved") return;
		await db
			.updateTable("mcp_agent_client")
			.set({ approval_status: "approved", approved_at: now, updated_at: now, revoked_at: null })
			.where("id", "=", existing.id)
			.where("approval_status", "=", "pending")
			.execute();
		return;
	}
	const displayName = oauthClientNameFromAccessToken(token) ?? clientId.slice(0, 100);
	try {
		await db
			.insertInto("mcp_agent_client")
			.values({
				id: randomUUID(),
				org_id: orgId,
				client_id: `agent_${randomUUID().replaceAll("-", "")}`,
				client_name: displayName,
				synced_client_name: displayName,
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
			.where("approval_status", "=", "pending")
			.execute();
	}
}

async function postMcp(
	path: "/" | "/mcp" | "/token_vault" | "/token_vault/mcp",
	token: string,
	body: Record<string, unknown>,
	headers?: Record<string, string>,
) {
	await bindClaimIdentityForTests(token);
	const response = await app.request(`https://mcp.envsync.cloud${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${token}`,
			...headers,
		},
		body: JSON.stringify(body),
	});
	const json = (await response.json().catch(() => null)) as RpcBody | null;
	return {
		status: response.status,
		json,
		wwwAuthenticate: response.headers.get("WWW-Authenticate"),
		expose: response.headers.get("Access-Control-Expose-Headers"),
	};
}

function toolNamesOf(body: RpcBody | null): string[] {
	const tools = body?.result?.tools;
	if (!Array.isArray(tools)) return [];
	return tools.map(tool => (typeof tool === "string" ? tool : tool?.name ?? ""));
}

function initializeBody() {
	return { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } };
}

function toolBody(name: string, args: Record<string, unknown> = {}) {
	return { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
}

function toolText(body: RpcBody | null) {
	return body?.result?.content?.[0]?.text ?? "";
}

function projectNames(body: RpcBody | null): string[] {
	const text = body?.result?.content?.[0]?.text;
	expect(body?.result?.content?.[0]?.type).toBe("text");
	expect(typeof text).toBe("string");
	const parsed = JSON.parse(text ?? "") as { projects?: Array<{ name?: string }> };
	expect(body?.result?.structuredContent).toEqual(parsed);
	return (parsed.projects ?? []).map(item => item.name ?? "");
}

const ROOT_RESOURCE_METADATA =
	'resource_metadata="https://mcp.envsync.cloud/.well-known/oauth-protected-resource"';
const ALIAS_RESOURCE_METADATA =
	'resource_metadata="https://mcp.envsync.cloud/.well-known/oauth-protected-resource/mcp"';

function expectChallenge(wwwAuthenticate: string | null) {
	const header = wwwAuthenticate ?? "";
	expect(header.includes(ROOT_RESOURCE_METADATA) || header.includes(ALIAS_RESOURCE_METADATA)).toBe(true);
}

function jwksFetchCount(url = jwksUrl) {
	return outbound.filter(call => call.url === url).length;
}

async function refusedJwksUrl() {
	const probe = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch() {
			return new Response("closed");
		},
	});
	const url = `http://127.0.0.1:${probe.port}/oidc/jwks`;
	probe.stop(true);
	return url;
}

async function accessTokens(count: number, orgId: string) {
	return Promise.all(
		Array.from({ length: count }, (_, index) =>
			signAccessToken({ claims: { org_id: orgId }, sub: `jwks-fail-${index}` }),
		),
	);
}

function expectAuthRejected(results: Array<Awaited<ReturnType<typeof postMcp>>>) {
	for (const res of results) {
		expect(res.status).toBe(401);
		expect(res.json?.code).toBe("AGENT_AUTH_REJECTED");
		expectChallenge(res.wwwAuthenticate);
	}
}

function generatedValue() {
	return randomBytes(24).toString("base64url");
}

function releaseJwks() {
	releaseJwksHold?.();
	releaseJwksHold = null;
	jwksHold = null;
}

function holdJwks() {
	releaseJwks();
	let release: () => void = () => {};
	jwksHold = new Promise(resolve => {
		release = () => resolve();
	});
	releaseJwksHold = release;
}

function isAtriumManagementRequest(url: string) {
	const base = config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
	return url.startsWith(`${base}/oauth/token`) || url.startsWith(`${base}/api/clients/`);
}

function hangForAbort(signal: AbortSignal | null | undefined): Promise<Response> {
	return new Promise((resolve, reject) => {
		const abort = () => reject(signal?.reason ?? new DOMException("The operation was aborted", "AbortError"));
		if (!signal) {
			reject(new DOMException("The operation was aborted", "AbortError"));
			return;
		}
		if (signal.aborted) {
			abort();
			return;
		}
		signal.addEventListener("abort", abort, { once: true });
	});
}

function mockAtriumManagement(url: string, init?: RequestInit): Promise<Response> | Response {
	const path = new URL(url).pathname;
	if (path === "/oauth/token" || path.endsWith("/oauth/token")) {
		return Response.json({ access_token: "test-management-token", expires_in: 3600 });
	}
	if (clientLookup.kind === "hang") return hangForAbort(init?.signal ?? null);
	if (clientLookup.kind === "status") return new Response("", { status: clientLookup.status });
	if (clientLookup.kind === "json") return Response.json(clientLookup.body);
	return new Response("", { status: 404 });
}

describe.serial("mcp atrium access token", () => {
	beforeAll(async () => {
		const rsa = await generateKeyPair("RS256", { extractable: true });
		rsaPrivate = rsa.privateKey;
		rsaPublicJwk = await exportJWK(rsa.publicKey);
		rsaPublicJwk.kid = "kid-a";
		rsaPublicJwk.alg = "RS256";
		rsaPublicJwk.use = "sig";

		const ec = await generateKeyPair("ES256", { extractable: true });
		ecPrivate = ec.privateKey;
		ecPublicJwk = await exportJWK(ec.publicKey);
		ecPublicJwk.kid = "kid-es";
		ecPublicJwk.alg = "ES256";
		ecPublicJwk.use = "sig";

		const other = await generateKeyPair("RS256", { extractable: true });
		otherPrivate = other.privateKey;

		server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			async fetch(req) {
				hits.push({ authorization: req.headers.get("authorization") });
				const hold = jwksHold;
				if (hold) await hold;
				if (jwksMode === "invalid") return new Response("{", { status: 200 });
				if (typeof jwksMode === "number") {
					return new Response("unavailable", { status: jwksMode });
				}
				return Response.json({ keys });
			},
		});
		jwksUrl = `http://127.0.0.1:${server.port}/oidc/jwks`;
		app = await createMcpApp();
	});

	beforeEach(() => {
		clock = Date.now();
		keys = [rsaPublicJwk];
		hits = [];
		outbound = [];
		jwksMode = "ok";
		config.ATRIUM_ISSUER = ISSUER;
		config.MCP_PUBLIC_BASE_URL = AUDIENCE;
		config.MCP_RESOURCE_PATH = "/";
		config.MCP_ATRIUM_ORG_CLAIM = "org_id";
		autoBindClaims = true;
		autoBindMembers = true;
		autoBindClientId = true;
		autoApproveAtriumClient = true;
		resetAtriumMcpAccessTokenForTests();
		setAtriumMcpAccessTokenForTests({
			now: () => clock,
			cooldownMs: COOLDOWN_MS,
			failureBackoffMs: FAILURE_BACKOFF_MS,
			jwksUrl,
		});
		resetAtriumRegisteredNameForTests();
		setAtriumRegisteredNameForTests({ now: () => clock });
		resetAtriumManagementTokenForTests();
		clientLookup = { kind: "absent" };
		releaseJwks();
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = requestUrl(input);
			const headers = new Headers(
				init?.headers ?? (input instanceof Request ? input.headers : undefined),
			);
			const body = typeof init?.body === "string" ? init.body : "";
			outbound.push({ url, authorization: headers.get("authorization"), body });
			if (isAtriumManagementRequest(url)) return mockAtriumManagement(url, init);
			return originalFetch(input, init);
		}) as typeof fetch;
	});

	afterEach(() => {
		releaseJwks();
		globalThis.fetch = originalFetch;
	});

	afterAll(() => {
		server.stop(true);
		globalThis.fetch = originalFetch;
		resetAtriumMcpAccessTokenForTests();
		config.ATRIUM_ISSUER = previousConfig.issuer;
		config.MCP_PUBLIC_BASE_URL = previousConfig.base;
		config.MCP_RESOURCE_PATH = previousConfig.path;
		config.MCP_ATRIUM_ORG_CLAIM = previousConfig.claim;
	});

	test("AC-1 valid Atrium access token is accepted on POST / and POST /mcp", async () => {
		const orgId = randomUUID();
		const token = await signAccessToken({ claims: { org_id: orgId }, sub: "user-valid" });
		for (const path of ["/", "/mcp"] as const) {
			const initialized = await postMcp(path, token, initializeBody());
			expect(initialized.status).toBe(200);
			expect(initialized.json?.result?.protocolVersion).toBe("2024-11-05");
			expect(initialized.json?.result?.serverInfo).toEqual({ name: "envsync-mcp", version: "1" });
			assertBodyOmitsToken(initialized.json, token);

			const called = await postMcp(path, token, toolBody("check_access"));
			expect(called.status).toBe(200);
			expect(toolText(called.json)).toBe("authentication successful");
			assertBodyOmitsToken(called.json, token);
		}

		const esToken = await signAccessToken({
			privateKey: ecPrivate,
			kid: "kid-es",
			alg: "ES256",
			claims: { org_id: orgId },
			sub: "user-es256",
		});
		keys = [rsaPublicJwk, ecPublicJwk];
		resetAtriumMcpAccessTokenForTests();
		setAtriumMcpAccessTokenForTests({
			now: () => clock,
			cooldownMs: COOLDOWN_MS,
			failureBackoffMs: FAILURE_BACKOFF_MS,
			jwksUrl,
		});
		const esCall = await postMcp("/mcp", esToken, toolBody("check_access"));
		expect(esCall.status).toBe(200);
		expect(toolText(esCall.json)).toBe("authentication successful");
		assertBodyOmitsToken(esCall.json, esToken);
		assertTokenNotForwarded(token);
		assertTokenNotForwarded(esToken);
		expect(hits.length).toBeGreaterThan(0);
		expect(hits.every(hit => !hit.authorization)).toBe(true);
	});

	test("streamable HTTP handshake echoes a supported protocol and accepts the /mcp audience", async () => {
		const orgId = randomUUID();
		const token = await signAccessToken({ claims: { org_id: orgId }, sub: "handshake-user" });

		const echoed = await postMcp("/", token, {
			jsonrpc: "2.0",
			id: 2,
			method: "initialize",
			params: { protocolVersion: "2025-11-25" },
		});
		expect(echoed.status).toBe(200);
		expect(echoed.json?.result?.protocolVersion).toBe("2025-11-25");
		expect(echoed.json?.result?.serverInfo).toEqual({ name: "envsync-mcp", version: "1" });

		const modern = await postMcp("/mcp", token, {
			jsonrpc: "2.0",
			id: 3,
			method: "initialize",
			params: { protocolVersion: "2026-07-28" },
		});
		expect(modern.status).toBe(200);
		expect(modern.json?.result?.protocolVersion).toBe("2025-11-25");

		for (const path of ["/", "/mcp"] as const) {
			const noted = await postMcp(path, token, {
				jsonrpc: "2.0",
				method: "notifications/initialized",
			});
			expect(noted.status).toBe(202);
			expect(noted.json).toBeNull();
			const notedWithId = await postMcp(path, token, {
				jsonrpc: "2.0",
				id: 9,
				method: "notifications/initialized",
			});
			expect(notedWithId.status).toBe(202);
			expect(notedWithId.json).toBeNull();

			const ping = await postMcp(path, token, { jsonrpc: "2.0", id: 4, method: "ping" });
			expect(ping.status).toBe(200);
			expect(ping.json?.result).toEqual({});

			const resources = await postMcp(path, token, { jsonrpc: "2.0", id: 5, method: "resources/list" });
			expect(resources.status).toBe(200);
			const resourceUris = ((resources.json?.result?.resources ?? []) as Array<{ uri?: string }>).map(item => item.uri);
			expect(resourceUris).toContain("envsync://agent-guide/tools/get_secret");

			const prompts = await postMcp(path, token, { jsonrpc: "2.0", id: 6, method: "prompts/list" });
			expect(prompts.status).toBe(200);
			expect(prompts.json?.result).toEqual({ prompts: [] });

			const discovered = await postMcp(path, token, { jsonrpc: "2.0", id: 7, method: "server/discover" });
			expect(discovered.status).toBe(200);
			const rpcError = (discovered.json as { error?: { code?: number; message?: string } } | null)?.error;
			expect(rpcError?.code).toBe(-32601);
			expect(rpcError?.message).toBe("Method not found");

			const listed = await postMcp(path, token, { jsonrpc: "2.0", id: 8, method: "tools/list" });
			expect(listed.status).toBe(200);
			const tools = listed.json?.result?.tools ?? [];
			expect(tools.length).toBeGreaterThan(0);
			expect(tools.every(tool => typeof tool !== "string")).toBe(true);
			const check = tools.find(tool => typeof tool !== "string" && tool.name === "check_access");
			const secrets = tools.find(tool => typeof tool !== "string" && tool.name === "list_secrets");
			expect(check && typeof check !== "string" ? check.inputSchema : undefined).toEqual({
				type: "object",
				properties: {},
			});
			expect(secrets && typeof secrets !== "string" ? secrets.inputSchema : undefined).toEqual({
				type: "object",
				properties: {
					app_id: { type: "string" },
					env_type_id: { type: "string" },
					plaintext: { type: "boolean" },
				},
				required: ["app_id", "env_type_id"],
			});
			expect(secrets && typeof secrets !== "string" ? (secrets as { scope?: string }).scope : undefined).toBe("mcp:secrets.read");
		}

		const aliasToken = await signAccessToken({
			claims: { org_id: orgId },
			sub: "alias-audience",
			audience: `${AUDIENCE}/mcp`,
		});
		const aliasInit = await postMcp("/mcp", aliasToken, initializeBody());
		expect(aliasInit.status).toBe(200);
		expect(aliasInit.json?.result?.protocolVersion).toBe("2024-11-05");
		const aliasOnRoot = await postMcp("/", aliasToken, toolBody("check_access"));
		expect(aliasOnRoot.status).toBe(200);
		expect(toolText(aliasOnRoot.json)).toBe("authentication successful");
	});

	test("AC-1 rejects wrong issuer, wrong audience, expired token, nbf, bad signature, none, and HMAC", async () => {
		const orgId = randomUUID();
		const cases = [
			await signAccessToken({
				claims: { org_id: orgId },
				issuer: "https://issuer.example.invalid",
			}),
			await signAccessToken({ claims: { org_id: orgId }, audience: "https://api.example.invalid" }),
			await signAccessToken({
				claims: { org_id: orgId },
				iat: Math.floor(clock / 1000) - 120,
				exp: Math.floor(clock / 1000) - 30,
			}),
			await signAccessToken({
				claims: { org_id: orgId },
				nbf: Math.floor(clock / 1000) + 300,
			}),
			await signAccessToken({ claims: { org_id: orgId }, privateKey: otherPrivate, kid: "kid-a" }),
			await signAccessToken({
				claims: { org_id: orgId },
				alg: "HS256",
				hmacSecret: new TextEncoder().encode("test-only-hmac-secret-value"),
			}),
		];
		const noneHeader = Buffer.from(
			JSON.stringify({ alg: "none", kid: "kid-a", typ: "at+jwt" }),
		).toString("base64url");
		const nonePayload = Buffer.from(
			JSON.stringify({
				iss: ISSUER,
				aud: AUDIENCE,
				sub: "user-none",
				org_id: orgId,
				exp: Math.floor(clock / 1000) + 600,
			}),
		).toString("base64url");
		cases.push(`${noneHeader}.${nonePayload}.`);

		for (const token of cases) {
			for (const path of ["/", "/mcp"] as const) {
				const res = await postMcp(path, token, initializeBody());
				expect(res.status).toBe(401);
				expect(res.json?.code).toBe("AGENT_AUTH_REJECTED");
				expectChallenge(res.wwwAuthenticate);
				assertBodyOmitsToken(res.json, token);
				assertTokenNotForwarded(token);
			}
		}
	});

	test("AC-1 refreshes JWKS for an unknown kid and accepts a rotated key", async () => {
		const orgId = randomUUID();
		const current = await signAccessToken({
			claims: { org_id: orgId },
			kid: "kid-a",
			sub: "user-rotate",
		});
		expect((await postMcp("/", current, initializeBody())).status).toBe(200);
		const afterWarm = hits.length;
		expect(afterWarm).toBeGreaterThan(0);

		const rotated = await generateKeyPair("RS256", { extractable: true });
		const rotatedJwk = await exportJWK(rotated.publicKey);
		rotatedJwk.kid = "kid-b";
		rotatedJwk.alg = "RS256";
		rotatedJwk.use = "sig";
		const unknown = await signAccessToken({
			privateKey: rotated.privateKey,
			kid: "kid-missing",
			claims: { org_id: orgId },
			sub: "user-unknown",
		});
		const rejected = await postMcp("/", unknown, initializeBody());
		expect(rejected.status).toBe(401);
		expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
		expect(hits.length).toBe(afterWarm + 1);

		const afterUnknown = hits.length;
		for (let index = 0; index < 4; index += 1) {
			const flooded = await signAccessToken({
				privateKey: rotated.privateKey,
				kid: `kid-flood-${index}`,
				claims: { org_id: orgId },
				sub: `user-flood-${index}`,
			});
			const res = await postMcp("/mcp", flooded, initializeBody());
			expect(res.status).toBe(401);
			expect(res.json?.code).toBe("AGENT_AUTH_REJECTED");
			assertTokenNotForwarded(flooded);
		}
		expect(hits.length).toBe(afterUnknown);

		clock += COOLDOWN_MS;
		keys = [rotatedJwk];
		const next = await signAccessToken({
			privateKey: rotated.privateKey,
			kid: "kid-b",
			claims: { org_id: orgId },
			sub: "user-rotated",
		});
		const accepted = await postMcp("/mcp", next, toolBody("check_access"));
		expect(accepted.status).toBe(200);
		expect(toolText(accepted.json)).toBe("authentication successful");
		expect(hits.length).toBe(afterUnknown + 1);
		assertBodyOmitsToken(accepted.json, next);
		assertTokenNotForwarded(next);
		expect(hits.every(hit => !hit.authorization)).toBe(true);
	});

	test("a cold JWKS cache serves concurrent requests with one fetch", async () => {
		holdJwks();
		const orgId = randomUUID();
		const tokens = await Promise.all(
			Array.from({ length: 6 }, (_, index) =>
				signAccessToken({ claims: { org_id: orgId }, sub: `cold-${index}` }),
			),
		);
		const pending = tokens.map(token => postMcp("/", token, toolBody("check_access")));
		let results: Awaited<ReturnType<typeof postMcp>>[] = [];
		try {
			for (let attempt = 0; attempt < 50 && hits.length < 1; attempt += 1) {
				await Bun.sleep(10);
			}
			expect(hits.length).toBe(1);
			await Bun.sleep(40);
			expect(hits.length).toBe(1);
		} finally {
			releaseJwks();
			results = await Promise.all(pending);
		}
		expect(results.map(item => item.status)).toEqual(tokens.map(() => 200));
		expect(results.every(item => toolText(item.json) === "authentication successful")).toBe(true);
		expect(hits.length).toBe(1);
		for (const token of tokens) assertTokenNotForwarded(token);
	});

	test("a failed JWKS fetch is one request per backoff window and then recovers", async () => {
		holdJwks();
		jwksMode = 500;
		const orgId = randomUUID();
		const tokens = await accessTokens(8, orgId);
		const pending = tokens.map(token => postMcp("/", token, initializeBody()));
		try {
			for (let attempt = 0; attempt < 50 && hits.length < 1; attempt += 1) {
				await Bun.sleep(10);
			}
			expect(hits.length).toBe(1);
			await Bun.sleep(40);
			expect(hits.length).toBe(1);
			expect(jwksFetchCount()).toBe(1);
		} finally {
			releaseJwks();
		}
		expectAuthRejected(await Promise.all(pending));
		expect(jwksFetchCount()).toBe(1);

		expectAuthRejected(
			await Promise.all(tokens.map(token => postMcp("/mcp", token, initializeBody()))),
		);
		expect(hits.length).toBe(1);
		expect(jwksFetchCount()).toBe(1);

		clock += FAILURE_BACKOFF_MS - 1;
		const stillBackingOff = await postMcp("/", tokens[0], initializeBody());
		expect(stillBackingOff.status).toBe(401);
		expect(stillBackingOff.json?.code).toBe("AGENT_AUTH_REJECTED");
		expectChallenge(stillBackingOff.wwwAuthenticate);
		expect(jwksFetchCount()).toBe(1);

		clock += 1;
		const retried = await postMcp("/", tokens[0], initializeBody());
		expect(retried.status).toBe(401);
		expect(retried.json?.code).toBe("AGENT_AUTH_REJECTED");
		expect(jwksFetchCount()).toBe(2);

		jwksMode = "ok";
		clock += FAILURE_BACKOFF_MS;
		const recovered = await postMcp("/", tokens[0], toolBody("check_access"));
		expect(recovered.status).toBe(200);
		expect(toolText(recovered.json)).toBe("authentication successful");
		expect(jwksFetchCount()).toBe(3);
		for (const token of tokens) assertTokenNotForwarded(token);
	});

	test("an invalid JWKS document is one fetch per backoff window", async () => {
		holdJwks();
		jwksMode = "invalid";
		const orgId = randomUUID();
		const tokens = await accessTokens(6, orgId);
		const pending = tokens.map(token => postMcp("/", token, initializeBody()));
		try {
			for (let attempt = 0; attempt < 50 && hits.length < 1; attempt += 1) {
				await Bun.sleep(10);
			}
			expect(hits.length).toBe(1);
			await Bun.sleep(30);
			expect(hits.length).toBe(1);
		} finally {
			releaseJwks();
		}
		expectAuthRejected(await Promise.all(pending));
		expect(jwksFetchCount()).toBe(1);
		expectAuthRejected(
			await Promise.all(tokens.map(token => postMcp("/mcp", token, initializeBody()))),
		);
		expect(jwksFetchCount()).toBe(1);

		jwksMode = "ok";
		clock += FAILURE_BACKOFF_MS;
		const recovered = await postMcp("/mcp", tokens[0], toolBody("check_access"));
		expect(recovered.status).toBe(200);
		expect(toolText(recovered.json)).toBe("authentication successful");
		expect(jwksFetchCount()).toBe(2);
	});

	test("a refused JWKS connection is one fetch per backoff window and then recovers", async () => {
		const refused = await refusedJwksUrl();
		const port = Number(new URL(refused).port);
		setAtriumMcpAccessTokenForTests({
			now: () => clock,
			cooldownMs: COOLDOWN_MS,
			failureBackoffMs: FAILURE_BACKOFF_MS,
			jwksUrl: refused,
		});
		const orgId = randomUUID();
		const tokens = await accessTokens(8, orgId);
		expectAuthRejected(
			await Promise.all(tokens.map(token => postMcp("/", token, initializeBody()))),
		);
		expect(jwksFetchCount(refused)).toBe(1);

		const revived = Bun.serve({
			port,
			hostname: "127.0.0.1",
			fetch() {
				return Response.json({ keys: [rsaPublicJwk] });
			},
		});
		try {
			expectAuthRejected(
				await Promise.all(tokens.map(token => postMcp("/mcp", token, initializeBody()))),
			);
			expect(jwksFetchCount(refused)).toBe(1);

			clock += FAILURE_BACKOFF_MS;
			const recovered = await postMcp("/", tokens[0], toolBody("check_access"));
			expect(recovered.status).toBe(200);
			expect(toolText(recovered.json)).toBe("authentication successful");
			expect(jwksFetchCount(refused)).toBe(2);
			expectChallenge(
				(await postMcp("/mcp", "opaque-agent-token-not-a-jwt", initializeBody())).wwwAuthenticate,
			);
			expect(jwksFetchCount(refused)).toBe(2);
		} finally {
			revived.stop(true);
		}
		for (const token of tokens) assertTokenNotForwarded(token);
	});

	test("a timed out JWKS fetch is one request per backoff window and then recovers", async () => {
		holdJwks();
		const orgId = randomUUID();
		const tokens = await accessTokens(6, orgId);
		const pending = tokens.map(token => postMcp("/", token, initializeBody()));
		for (let attempt = 0; attempt < 50 && hits.length < 1; attempt += 1) {
			await Bun.sleep(10);
		}
		expect(hits.length).toBe(1);
		await Bun.sleep(40);
		expect(hits.length).toBe(1);
		expectAuthRejected(await Promise.all(pending));
		expect(jwksFetchCount()).toBe(1);

		expectAuthRejected(
			await Promise.all(tokens.map(token => postMcp("/mcp", token, initializeBody()))),
		);
		expect(jwksFetchCount()).toBe(1);

		releaseJwks();
		const whileBackedOff = await postMcp("/", tokens[0], initializeBody());
		expect(whileBackedOff.status).toBe(401);
		expect(whileBackedOff.json?.code).toBe("AGENT_AUTH_REJECTED");
		expectChallenge(whileBackedOff.wwwAuthenticate);
		expect(jwksFetchCount()).toBe(1);

		clock += FAILURE_BACKOFF_MS;
		const recovered = await postMcp("/", tokens[0], toolBody("check_access"));
		expect(recovered.status).toBe(200);
		expect(toolText(recovered.json)).toBe("authentication successful");
		expect(jwksFetchCount()).toBe(2);
		for (const token of tokens) assertTokenNotForwarded(token);
	});

	test("a cached JWKS key still verifies while a failed refresh is backing off", async () => {
		const orgId = randomUUID();
		const current = await signAccessToken({
			claims: { org_id: orgId },
			kid: "kid-a",
			sub: "cached-during-backoff",
		});
		expect((await postMcp("/", current, toolBody("check_access"))).status).toBe(200);
		expect(jwksFetchCount()).toBe(1);

		jwksMode = 500;
		const missing = await signAccessToken({
			privateKey: otherPrivate,
			kid: "kid-refresh-down",
			claims: { org_id: orgId },
			sub: "refresh-down",
		});
		const rejected = await postMcp("/", missing, initializeBody());
		expect(rejected.status).toBe(401);
		expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
		expectChallenge(rejected.wwwAuthenticate);
		expect(jwksFetchCount()).toBe(2);

		const again = await postMcp("/mcp", missing, initializeBody());
		expect(again.status).toBe(401);
		expect(jwksFetchCount()).toBe(2);

		const still = await postMcp("/mcp", current, toolBody("check_access"));
		expect(still.status).toBe(200);
		expect(toolText(still.json)).toBe("authentication successful");
		expect(jwksFetchCount()).toBe(2);
		assertTokenNotForwarded(current);
		assertTokenNotForwarded(missing);
	});

	test("mcp_agent_token does not fetch JWKS while Atrium is unreachable", async () => {
		const refused = await refusedJwksUrl();
		setAtriumMcpAccessTokenForTests({
			now: () => clock,
			cooldownMs: COOLDOWN_MS,
			failureBackoffMs: FAILURE_BACKOFF_MS,
			jwksUrl: refused,
		});
		const seed = await seedOrg();
		const project = await seedApp(seed.org.id, { name: "Backoff agent project" });
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Backoff agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as {
			id: string;
			client_id: string;
			client_secret: string;
		};
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const accessToken = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		const called = await postMcp("/", accessToken, toolBody("list_projects"));
		expect(called.status).toBe(200);
		expect(projectNames(called.json)).toContain(project.name);
		expect(jwksFetchCount(refused)).toBe(0);

		const atrium = await signAccessToken({ claims: { org_id: seed.org.id }, sub: "during-agent" });
		const rejected = await postMcp("/mcp", atrium, initializeBody());
		expect(rejected.status).toBe(401);
		expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
		expectChallenge(rejected.wwwAuthenticate);
		expect(jwksFetchCount(refused)).toBe(1);

		const again = await postMcp("/mcp", accessToken, toolBody("check_access"));
		expect(again.status).toBe(200);
		expect(toolText(again.json)).toBe("authentication successful");
		expect(jwksFetchCount(refused)).toBe(1);
		assertTokenNotForwarded(accessToken);
		assertTokenNotForwarded(atrium);
	});

	test("AC-2 approved mcp_agent_token authenticates on POST / and POST /mcp", async () => {
		const seed = await seedOrg();
		const other = await seedOrg();
		const project = await seedApp(seed.org.id, { name: "Agent org project" });
		await seedApp(other.org.id, { name: "Other org project" });
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);

		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Regression agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as {
			id: string;
			client_id: string;
			client_secret: string;
		};
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const accessToken = ((await issued.json()) as { access_token: string }).access_token;

		const pending = await postMcp("/", accessToken, toolBody("check_access"));
		expect(pending.status).toBe(200);
		expect(toolText(pending.json).includes("approval required")).toBe(true);
		const pendingList = await postMcp("/mcp", accessToken, {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/list",
		});
		expect(pendingList.status).toBe(403);
		expect(pendingList.json?.code).toBe("AGENT_NOT_APPROVED");
		const pendingInit = await postMcp("/", accessToken, initializeBody());
		expect(pendingInit.status).toBe(403);
		expect(pendingInit.json?.code).toBe("AGENT_NOT_APPROVED");
		const pendingNote = await postMcp("/", accessToken, {
			jsonrpc: "2.0",
			method: "notifications/initialized",
		});
		expect(pendingNote.status).toBe(202);
		expect(pendingNote.json).toBeNull();

		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		for (const path of ["/", "/mcp"] as const) {
			const called = await postMcp(path, accessToken, toolBody("list_projects"));
			expect(called.status).toBe(200);
			const names = projectNames(called.json);
			expect(names).toContain(project.name);
			expect(names).not.toContain("Other org project");
			assertBodyOmitsToken(called.json, accessToken);

			const listed = await postMcp(path, accessToken, {
				jsonrpc: "2.0",
				id: 1,
				method: "tools/list",
			});
			expect(listed.status).toBe(200);
			expect(JSON.stringify(listed.json).includes("list_projects")).toBe(true);

			const initialized = await postMcp(path, accessToken, initializeBody());
			expect(initialized.status).toBe(200);
			expect(initialized.json?.result?.protocolVersion).toBe("2024-11-05");
			expect(initialized.json?.result?.serverInfo).toEqual({ name: "envsync-mcp", version: "1" });
		}

		const switched = await postMcp("/", accessToken, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": other.org.id,
		});
		expect(switched.status).toBe(200);
		expect(projectNames(switched.json)).toContain(project.name);

		const apiAlias = await testRequest("/api/mcp", {
			method: "POST",
			token: accessToken,
			body: toolBody("check_access"),
		});
		expect(apiAlias.status).toBe(200);
		expect(toolText((await apiAlias.json()) as RpcBody)).toBe("authentication successful");

		const unknownOpaque = "opaque-agent-token-not-a-jwt";
		for (const path of ["/", "/mcp"] as const) {
			const rejected = await postMcp(path, unknownOpaque, toolBody("check_access"));
			expect(rejected.status).toBe(401);
			expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
			expectChallenge(rejected.wwwAuthenticate);
		}
	});

	test("AC-3 one-org user fixture", async () => {
		const bound = await seedOrg({ orgName: "Bound Org" });
		const other = await seedOrg({ orgName: "Other Org" });
		const boundProject = await seedApp(bound.org.id, { name: "Bound project" });
		await seedApp(other.org.id, { name: "Foreign project" });
		const token = await signAccessToken({
			claims: { org_id: bound.org.id },
			sub: "one-org-user",
		});

		for (const path of ["/", "/mcp"] as const) {
			const listed = await postMcp(path, token, toolBody("list_projects"));
			expect(listed.status).toBe(200);
			const names = projectNames(listed.json);
			expect(names).toEqual([boundProject.name]);
			assertBodyOmitsToken(listed.json, token);
		}

		const header = await postMcp("/", token, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": other.org.id,
		});
		expect(header.status).toBe(403);
		expect(header.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const args = await postMcp("/mcp", token, toolBody("list_projects", { org_id: other.org.id }));
		expect(args.status).toBe(403);
		expect(args.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const params = await postMcp("/", token, {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "create_secret", org_id: other.org.id, arguments: { org_id: bound.org.id } },
		});
		expect(params.status).toBe(403);
		expect(params.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const db = await getDB();
		const writes = await db
			.selectFrom("mcp_change_request")
			.select("id")
			.where("org_id", "=", other.org.id)
			.execute();
		expect(writes).toHaveLength(0);

		const sameHeader = await postMcp("/mcp", token, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": bound.org.id,
		});
		expect(sameHeader.status).toBe(200);
		expect(projectNames(sameHeader.json)).toEqual([
			boundProject.name,
		]);

		const stillBound = await postMcp("/", token, toolBody("list_projects"));
		expect(stillBound.status).toBe(200);
		expect(projectNames(stillBound.json)).toEqual([
			boundProject.name,
		]);
		assertTokenNotForwarded(token);
	});

	test("AC-3 multi-org user fixture", async () => {
		const first = await seedOrg({ orgName: "Multi A" });
		const second = await seedOrg({ orgName: "Multi B" });
		await seedApp(first.org.id, { name: "Project A" });
		await seedApp(second.org.id, { name: "Project B" });
		const sub = "multi-org-user";

		const both = await signAccessToken({
			claims: { org_id: [first.org.id, second.org.id] },
			sub,
		});
		for (const path of ["/", "/mcp"] as const) {
			const rejected = await postMcp(path, both, initializeBody());
			expect(rejected.status).toBe(401);
			expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
			expectChallenge(rejected.wwwAuthenticate);
			assertBodyOmitsToken(rejected.json, both);
		}

		const tokenA = await signAccessToken({ claims: { org_id: first.org.id }, sub });
		const listedA = await postMcp("/", tokenA, toolBody("list_projects"));
		expect(listedA.status).toBe(200);
		expect(projectNames(listedA.json)).toEqual(["Project A"]);

		const tokenB = await signAccessToken({ claims: { org_id: second.org.id }, sub });
		const listedB = await postMcp("/mcp", tokenB, toolBody("list_projects"));
		expect(listedB.status).toBe(200);
		expect(projectNames(listedB.json)).toEqual(["Project B"]);

		const switchOnB = await postMcp("/mcp", tokenB, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": first.org.id,
		});
		expect(switchOnB.status).toBe(403);
		expect(switchOnB.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const stillA = await postMcp("/", tokenA, toolBody("list_projects"));
		expect(stillA.status).toBe(200);
		expect(projectNames(stillA.json)).toEqual(["Project A"]);
		assertTokenNotForwarded(tokenA);
		assertTokenNotForwarded(tokenB);
		assertTokenNotForwarded(both);
	});

	test("AC-3 reads the configured org claim and ignores a second claim", async () => {
		const bound = await seedOrg();
		const other = await seedOrg();
		await seedApp(bound.org.id, { name: "Claim project" });
		await seedApp(other.org.id, { name: "Ignored project" });
		config.MCP_ATRIUM_ORG_CLAIM = "tenant_org";
		const token = await signAccessToken({
			claims: { tenant_org: bound.org.id, org_id: other.org.id },
			sub: "claim-user",
		});
		const listed = await postMcp("/", token, toolBody("list_projects"));
		expect(listed.status).toBe(200);
		expect(projectNames(listed.json)).toEqual(["Claim project"]);
		const missing = await signAccessToken({
			claims: { org_id: bound.org.id },
			sub: "claim-user",
		});
		const rejected = await postMcp("/mcp", missing, initializeBody());
		expect(rejected.status).toBe(401);
		expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
	});

	test("rejects an Atrium token whose typ is not at+jwt", async () => {
		const orgId = randomUUID();
		const cases: Array<{ typ: string | null; ok: boolean }> = [
			{ typ: null, ok: false },
			{ typ: "JWT", ok: false },
			{ typ: "AT+JWT", ok: true },
			{ typ: "application/at+jwt", ok: true },
		];
		for (const item of cases) {
			const token = await signAccessToken({
				claims: { org_id: orgId },
				sub: "typ-user",
				typ: item.typ,
			});
			const called = await postMcp("/mcp", token, toolBody("check_access"));
			if (item.ok) {
				expect(called.status).toBe(200);
				expect(toolText(called.json)).toBe("authentication successful");
			} else {
				expect(called.status).toBe(401);
				expect(called.json?.code).toBe("AGENT_AUTH_REJECTED");
				expectChallenge(called.wwwAuthenticate);
			}
			assertBodyOmitsToken(called.json, token);
			assertTokenNotForwarded(token);
		}
	});

	test("AC-3 Atrium writes stage a pending change request authored by the OAuth client", async () => {
		const bound = await seedOrg({ orgName: "Author Org" });
		setupUserOrgTuples(bound.masterUser.id, bound.org.id, {
			is_master: true,
			is_admin: true,
			can_view: true,
			can_edit: true,
		});
		const keys = generateVaultKeyPair();
		const app = await seedApp(bound.org.id, {
			name: "Author project",
			enableSecrets: true,
			isManagedSecret: true,
			publicKey: keys.publicKey,
			privateKey: keys.privateKey,
		});
		const envType = await seedEnvType(bound.org.id, app.id);
		await MockFGAClient.writeTuples([
			{ user: `app:${app.id}`, relation: "app", object: `env_type:${envType.id}` },
			{ user: `org:${bound.org.id}`, relation: "org", object: `env_type:${envType.id}` },
			{ user: `org:${bound.org.id}`, relation: "org", object: `app:${app.id}` },
		]);
		const oauthClientId = `oauth-${randomUUID()}`;
		const otherParty = `azp-${randomUUID()}`;
		const clientName = "Docs Bot";
		const sub = "writer-user";
		const forbiddenValue = generatedValue();
		const storedValue = "operator-supplied-secret";
		const token = await signAccessToken({
			claims: {
				org_id: bound.org.id,
				client_id: oauthClientId,
				azp: otherParty,
				client_name: clientName,
			},
			sub,
		});

		const listed = await postMcp("/", token, toolBody("list_projects"));
		expect(listed.status).toBe(200);
		const db = await getDB();
		const before = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "approval_status"])
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(before).toHaveLength(1);
		expect(before[0]?.approval_status).toBe("approved");

		const rejected = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "CREATE_KEY",
				value: forbiddenValue,
			}),
		);
		expect(rejected.status).toBe(422);
		expect(rejected.json?.code).toBe("MCP_SECRET_VALUE_FORBIDDEN");
		expect(rejected.json?.error).toBe("Values cannot be sent through MCP. Add secrets on the project's Secrets page in the dashboard. For variables, run: envsync push");
		expect(JSON.stringify(rejected.json).includes(forbiddenValue)).toBe(false);
		expect(await db.selectFrom("mcp_change_request").select("id").where("org_id", "=", bound.org.id).execute()).toHaveLength(0);

		const created = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "CREATE_KEY",
			}),
		);
		expect(created.status).toBe(200);
		const createdBody = created.json as {
			result?: {
				content?: Array<{ type?: string; text?: string }>;
				structuredContent?: { change_request_id?: string; status?: string };
			};
		} | null;
		expect(createdBody?.result?.content?.[0]?.type).toBe("text");
		expect(JSON.parse(createdBody?.result?.content?.[0]?.text ?? "{}")).toEqual(
			createdBody?.result?.structuredContent,
		);
		expect(createdBody?.result?.structuredContent?.status).toBe("pending");

		const second = await postMcp(
			"/mcp",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "CREATE_KEY_2",
			}),
		);
		expect(second.status).toBe(200);
		const secondBody = second.json as {
			result?: {
				content?: Array<{ type?: string; text?: string }>;
				structuredContent?: { change_request_id?: string; status?: string };
			};
		} | null;
		expect(secondBody?.result?.content?.[0]?.type).toBe("text");
		expect(JSON.parse(secondBody?.result?.content?.[0]?.text ?? "{}")).toEqual(
			secondBody?.result?.structuredContent,
		);
		expect(secondBody?.result?.structuredContent?.status).toBe("pending");

		const authors = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "org_id", "client_id", "client_name", "approval_status", "atrium_client_id"])
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(authors).toHaveLength(1);
		const author = authors[0];
		expect(author?.atrium_client_id).toBe(oauthClientId);
		expect(author?.client_name).toBe(clientName);
		expect(author?.approval_status).toBe("approved");
		expect(author?.client_id.startsWith("agent_")).toBe(true);
		expect(author?.client_id).not.toBe(oauthClientId);

		const changes = await db
			.selectFrom("mcp_change_request")
			.select([
				"id",
				"org_id",
				"agent_client_id",
				"operation",
				"status",
				"key",
				"proposed_value",
				"metadata",
			])
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(changes).toHaveLength(2);
		for (const change of changes) {
			expect(change.agent_client_id).toBe(author?.id);
			expect(change.status).toBe("pending");
			expect(change.org_id).toBe(bound.org.id);
			expect((change.metadata as { atrium_sub?: string }).atrium_sub).toBe(sub);
		}
		const createRow = changes.find(change => change.key === "CREATE_KEY");
		const secondRow = changes.find(change => change.key === "CREATE_KEY_2");
		expect(createRow?.operation).toBe("CREATE");
		expect(secondRow?.operation).toBe("CREATE");
		expect(createRow?.proposed_value).toBe("");
		expect(secondRow?.proposed_value).toBe("");

		const secretsBefore = await db
			.selectFrom("mcp_secret")
			.select("id")
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(secretsBefore).toHaveLength(0);

		const emptyApply = await testRequest(`/api/mcp/change-requests/${createRow?.id}/approve`, {
			method: "POST",
			token: bound.masterUser.token,
		});
		expect(emptyApply.status).toBe(422);
		expect((await emptyApply.json()).code).toBe("MCP_SECRET_VALUE_REQUIRED");

		const applied = await testRequest(`/api/mcp/change-requests/${createRow?.id}/approve`, {
			method: "POST",
			token: bound.masterUser.token,
			body: { value: storedValue },
		});
		expect(applied.status).toBe(200);
		const secretsAfter = await db
			.selectFrom("mcp_secret")
			.select(["key", "value"])
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(secretsAfter).toHaveLength(0);
		const pit = await SecretStorePiTService.getCurrentSecretState({
			org_id: bound.org.id,
			app_id: app.id,
			env_type_id: envType.id,
		});
		expect(pit.map(row => row.key)).toEqual(["CREATE_KEY"]);
		expect(JSON.stringify(await applied.json()).includes(storedValue)).toBe(false);

		const listedSecrets = await postMcp(
			"/",
			token,
			toolBody("list_secrets", { app_id: app.id, env_type_id: envType.id }),
		);
		expect(listedSecrets.status).toBe(200);
		expect(JSON.stringify(listedSecrets.json).includes("CREATE_KEY")).toBe(true);
		expect(JSON.stringify(listedSecrets.json).includes(storedValue)).toBe(false);

		const stillPending = await db
			.selectFrom("mcp_change_request")
			.select(["status"])
			.where("id", "=", secondRow?.id ?? "")
			.executeTakeFirst();
		expect(stillPending?.status).toBe("pending");
		assertTokenNotForwarded(token);
		resetVaultStore();
	});

	test("AC-3 reuses one agent client for the same OAuth client and org", async () => {
		const bound = await seedOrg({ orgName: "Reuse Org" });
		const other = await seedOrg({ orgName: "Reuse Other" });
		const app = await seedApp(bound.org.id, { name: "Reuse project" });
		const otherApp = await seedApp(other.org.id, { name: "Reuse other project" });
		const envType = await seedEnvType(bound.org.id, app.id);
		const otherEnv = await seedEnvType(other.org.id, otherApp.id);
		const oauthClientId = `oauth-${randomUUID()}`;
		const first = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: oauthClientId },
			sub: "reuse-user-a",
		});
		const second = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Named Later" },
			sub: "reuse-user-b",
		});

		const warmed = await postMcp("/", first, toolBody("check_access"));
		expect(warmed.status).toBe(200);
		const staged = await Promise.all([
			postMcp(
				"/",
				first,
				toolBody("create_secret", {
					app_id: app.id,
					env_type_id: envType.id,
					key: "RACE_A",
				}),
			),
			postMcp(
				"/mcp",
				first,
				toolBody("create_secret", {
					app_id: app.id,
					env_type_id: envType.id,
					key: "RACE_B",
				}),
			),
		]);
		expect(staged.map(item => item.status)).toEqual([200, 200]);

		const again = await postMcp(
			"/",
			second,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "RACE_C",
			}),
		);
		expect(again.status).toBe(200);

		const db = await getDB();
		const authors = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "client_name", "atrium_client_id"])
			.where("org_id", "=", bound.org.id)
			.where("atrium_client_id", "=", oauthClientId)
			.execute();
		expect(authors).toHaveLength(1);
		expect(authors[0]?.client_name).toBe(oauthClientId);

		const changes = await db
			.selectFrom("mcp_change_request")
			.select(["agent_client_id"])
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(changes).toHaveLength(3);
		expect(new Set(changes.map(change => change.agent_client_id)).size).toBe(1);

		const raceClientId = `oauth-race-${randomUUID()}`;
		const resolved = await Promise.all(
			Array.from({ length: 8 }, () =>
				AgentClientService.bindAtriumClient({
					orgId: bound.org.id,
					atriumClientId: raceClientId,
					clientName: "Race Bot",
				}),
			),
		);
		const raceIds = new Set(resolved.map(item => item.id));
		expect(raceIds.size).toBe(1);
		const afterRace = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "client_name", "approval_status"])
			.where("org_id", "=", bound.org.id)
			.where("atrium_client_id", "=", raceClientId)
			.execute();
		expect(afterRace).toHaveLength(1);
		expect(afterRace[0]?.client_name).toBe("Race Bot");
		expect(afterRace[0]?.approval_status).toBe("pending");
		expect(afterRace[0]?.id).not.toBe(authors[0]?.id);

		const otherToken = await signAccessToken({
			claims: { org_id: other.org.id, azp: oauthClientId },
			sub: "reuse-user-c",
		});
		const otherWrite = await postMcp(
			"/mcp",
			otherToken,
			toolBody("create_secret", {
				app_id: otherApp.id,
				env_type_id: otherEnv.id,
				key: "OTHER_KEY",
			}),
		);
		expect(otherWrite.status).toBe(200);
		const otherAuthors = await db
			.selectFrom("mcp_agent_client")
			.select(["id", "client_name", "approval_status"])
			.where("org_id", "=", other.org.id)
			.where("atrium_client_id", "=", oauthClientId)
			.execute();
		expect(otherAuthors).toHaveLength(1);
		expect(otherAuthors[0]?.id).not.toBe(authors[0]?.id);
		expect(otherAuthors[0]?.client_name).toBe(oauthClientId);
		expect(otherAuthors[0]?.approval_status).toBe("approved");
	});

	test("resolveAtriumAuthor refuses pending and revoked clients", async () => {
		const bound = await seedOrg({ orgName: "Author Gate Org" });
		const pendingClientId = `pending-${randomUUID()}`;
		const pending = await AgentClientService.resolveAtriumAuthor({
			orgId: bound.org.id,
			atriumClientId: pendingClientId,
			clientName: "Pending Bot",
		});
		expect(pending.ok).toBe(false);
		if (!pending.ok) {
			expect(pending.status).toBe(403);
			expect(pending.code).toBe("AGENT_NOT_APPROVED");
		}

		const revokedClientId = `revoked-${randomUUID()}`;
		const boundRow = await AgentClientService.bindAtriumClient({
			orgId: bound.org.id,
			atriumClientId: revokedClientId,
			clientName: "Revoke Bot",
		});
		const db = await getDB();
		await db
			.updateTable("mcp_agent_client")
			.set({ approval_status: "revoked", revoked_at: new Date(), updated_at: new Date() })
			.where("id", "=", boundRow.id)
			.execute();
		const revoked = await AgentClientService.resolveAtriumAuthor({
			orgId: bound.org.id,
			atriumClientId: revokedClientId,
			clientName: "Revoke Bot",
		});
		expect(revoked.ok).toBe(false);
		if (!revoked.ok) {
			expect(revoked.status).toBe(403);
			expect(revoked.code).toBe("AGENT_REVOKED");
		}
	});

	test("AC-3 rejects a write with no client_id or azp and stores nothing", async () => {
		autoBindClientId = false;
		const bound = await seedOrg({ orgName: "No Client Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const token = await signAccessToken({
			claims: { org_id: bound.org.id },
			sub: "no-client-user",
		});
		const listed = await postMcp("/", token, toolBody("list_projects"));
		expect(listed.status).toBe(400);
		expect(listed.json?.code).toBe("MCP_AUTHOR_CLIENT_REQUIRED");

		const rejected = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "MISSING_CLIENT",
			}),
		);
		expect(rejected.status).toBe(400);
		expect(rejected.json?.code).toBe("MCP_AUTHOR_CLIENT_REQUIRED");
		expect(rejected.json?.error).toContain("client_id");

		const db = await getDB();
		const authors = await db
			.selectFrom("mcp_agent_client")
			.select("id")
			.where("org_id", "=", bound.org.id)
			.execute();
		const changes = await db
			.selectFrom("mcp_change_request")
			.select("id")
			.where("org_id", "=", bound.org.id)
			.execute();
		const secrets = await db
			.selectFrom("mcp_secret")
			.select("id")
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(authors).toHaveLength(0);
		expect(changes).toHaveLength(0);
		expect(secrets).toHaveLength(0);
	});

	test("AC-3 cross-org Atrium write stores nothing", async () => {
		autoApproveAtriumClient = false;
		const bound = await seedOrg({ orgName: "Cross Bound" });
		const other = await seedOrg({ orgName: "Cross Other" });
		const app = await seedApp(bound.org.id, { name: "Cross project" });
		const envType = await seedEnvType(bound.org.id, app.id);
		const oauthClientId = `oauth-${randomUUID()}`;
		const token = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Cross Bot" },
			sub: "cross-user",
		});

		const byHeader = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "CROSS_KEY",
			}),
			{ "X-EnvSync-Org-Id": other.org.id },
		);
		expect(byHeader.status).toBe(403);
		expect(byHeader.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const byParams = await postMcp("/mcp", token, {
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: {
				name: "create_secret",
				org_id: other.org.id,
				arguments: {
					app_id: app.id,
					env_type_id: envType.id,
					key: "CROSS_KEY",
					org_id: bound.org.id,
				},
			},
		});
		expect(byParams.status).toBe(403);
		expect(byParams.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const db = await getDB();
		for (const orgId of [bound.org.id, other.org.id]) {
			const authors = await db
				.selectFrom("mcp_agent_client")
				.select("id")
				.where("org_id", "=", orgId)
				.execute();
			const changes = await db
				.selectFrom("mcp_change_request")
				.select("id")
				.where("org_id", "=", orgId)
				.execute();
			const secrets = await db
				.selectFrom("mcp_secret")
				.select("id")
				.where("org_id", "=", orgId)
				.execute();
			expect(authors).toHaveLength(0);
			expect(changes).toHaveLength(0);
			expect(secrets).toHaveLength(0);
		}
	});

	test("AC-3 a revoked Atrium author cannot stage another change request", async () => {
		const bound = await seedOrg({ orgName: "Revoke Author Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const oauthClientId = `oauth-${randomUUID()}`;
		const token = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Revoked Bot" },
			sub: "revoke-user",
		});
		const staged = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "REVOKE_KEY",
			}),
		);
		expect(staged.status).toBe(200);
		const db = await getDB();
		const author = await db
			.selectFrom("mcp_agent_client")
			.select(["id"])
			.where("org_id", "=", bound.org.id)
			.where("atrium_client_id", "=", oauthClientId)
			.executeTakeFirst();
		expect(author?.id).toBeTruthy();
		const revoked = await testRequest(`/api/mcp/agent-access/${author?.id}/revoke`, {
			method: "POST",
			token: bound.masterUser.token,
		});
		expect(revoked.status).toBe(200);

		const again = await postMcp(
			"/mcp",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "REVOKE_KEY_2",
			}),
		);
		expect(again.status).toBe(403);
		expect(again.json?.code).toBe("AGENT_REVOKED");

		const authors = await db
			.selectFrom("mcp_agent_client")
			.select("id")
			.where("atrium_client_id", "=", oauthClientId)
			.execute();
		const changes = await db
			.selectFrom("mcp_change_request")
			.select("id")
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(authors).toHaveLength(1);
		expect(changes).toHaveLength(1);
	});

	test("agent client name uses registered metadata, then the claim, then the client id", async () => {
		const bound = await seedOrg({ orgName: "Name Org" });
		const app = await seedApp(bound.org.id, { name: "Name project" });
		const envType = await seedEnvType(bound.org.id, app.id);
		const db = await getDB();

		async function stage(oauthClientId: string, claim: string | null) {
			const claims: Record<string, unknown> = { org_id: bound.org.id, client_id: oauthClientId };
			if (claim) claims.client_name = claim;
			const token = await signAccessToken({ claims, sub: `name-${oauthClientId}` });
			const staged = await postMcp(
				"/",
				token,
				toolBody("create_secret", {
					app_id: app.id,
					env_type_id: envType.id,
					key: `KEY_${oauthClientId.slice(0, 8)}`,
				}),
			);
			expect(staged.status).toBe(200);
			const row = await db
				.selectFrom("mcp_agent_client")
				.select(["client_name"])
				.where("org_id", "=", bound.org.id)
				.where("atrium_client_id", "=", oauthClientId)
				.executeTakeFirst();
			return row?.client_name ?? "";
		}

		const registeredId = `oauth-reg-${randomUUID()}`;
		clientLookup = { kind: "json", body: { name: "Registered Bot", client_name: "" } };
		expect(await stage(registeredId, "Claim Bot")).toBe("Registered Bot");

		const rfcId = `oauth-rfc-${randomUUID()}`;
		clientLookup = { kind: "json", body: { client_name: "RFC Bot", name: "Mgmt Bot" } };
		expect(await stage(rfcId, "Claim Bot")).toBe("RFC Bot");

		const managedOnlyId = `oauth-mgmt-${randomUUID()}`;
		clientLookup = { kind: "json", body: { client_name: "   ", name: "From Management" } };
		expect(await stage(managedOnlyId, "Claim Bot")).toBe("From Management");

		const longId = `oauth-long-${randomUUID()}`;
		clientLookup = { kind: "json", body: { name: "R".repeat(81) } };
		expect(await stage(longId, "Short Claim")).toBe("R".repeat(81));

		const truncatedId = `oauth-trunc-${randomUUID()}`;
		clientLookup = { kind: "json", body: { name: "R".repeat(140) } };
		expect(await stage(truncatedId, "Short Claim")).toBe("R".repeat(100));

		clientLookup = { kind: "absent" };
		const claimId = `oauth-claim-${randomUUID()}`;
		expect(await stage(claimId, "Claim Only")).toBe("Claim Only");

		const bareId = `oauth-bare-${randomUUID()}`;
		expect(await stage(bareId, null)).toBe(bareId);
	});

	test("a later login refreshes a registered name and keeps an operator rename", async () => {
		const bound = await seedOrg({ orgName: "Rename Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const oauthClientId = `oauth-rename-${randomUUID()}`;
		const token = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Claim Bot" },
			sub: "rename-user",
			exp: Math.floor(clock / 1000) + 3600,
		});
		clientLookup = { kind: "json", body: { name: "Old Bot" } };
		const staged = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "RENAME_KEY",
			}),
		);
		expect(staged.status).toBe(200);

		const db = await getDB();
		const read = () =>
			db
				.selectFrom("mcp_agent_client")
				.select(["id", "client_name", "synced_client_name"])
				.where("org_id", "=", bound.org.id)
				.where("atrium_client_id", "=", oauthClientId)
				.executeTakeFirst();
		expect((await read())?.client_name).toBe("Old Bot");

		clientLookup = { kind: "json", body: { name: "New Bot" } };
		expect((await postMcp("/", token, toolBody("check_access"))).status).toBe(200);
		expect((await read())?.client_name).toBe("Old Bot");

		clock += ATRIUM_REGISTERED_NAME_TTL_MS + 1;
		expect((await postMcp("/", token, toolBody("check_access"))).status).toBe(200);
		const renamed = await read();
		expect(renamed?.client_name).toBe("New Bot");
		expect(renamed?.synced_client_name).toBe("New Bot");

		await db
			.updateTable("mcp_agent_client")
			.set({ client_name: "Finance Desk" })
			.where("id", "=", renamed?.id ?? "")
			.execute();
		clientLookup = { kind: "json", body: { name: "Newer Bot" } };
		clock += ATRIUM_REGISTERED_NAME_TTL_MS + 1;
		expect((await postMcp("/mcp", token, toolBody("check_access"))).status).toBe(200);
		const kept = await read();
		expect(kept?.client_name).toBe("Finance Desk");
		expect(kept?.synced_client_name).toBe("New Bot");
	});

	test("a client lookup failure does not block authentication or a write", async () => {
		const bound = await seedOrg({ orgName: "Lookup Fail Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		setAtriumRegisteredNameForTests({ now: () => clock, timeoutMs: 40 });

		const hangId = `oauth-hang-${randomUUID()}`;
		const hangToken = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: hangId, client_name: "Fallback Bot" },
			sub: "hang-user",
		});
		clientLookup = { kind: "hang" };
		const authed = await postMcp("/", hangToken, toolBody("check_access"));
		expect(authed.status).toBe(200);
		expect(toolText(authed.json)).toBe("authentication successful");
		const hungWrite = await postMcp(
			"/",
			hangToken,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "HANG_KEY",
			}),
		);
		expect(hungWrite.status).toBe(200);

		async function nameAfter(status: number, key: string) {
			const oauthClientId = `oauth-http-${status}-${randomUUID()}`;
			clientLookup = { kind: "status", status };
			const token = await signAccessToken({
				claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Status Bot" },
				sub: `status-${status}`,
			});
			const called = await postMcp("/", token, toolBody("check_access"));
			expect(called.status).toBe(200);
			const staged = await postMcp(
				"/mcp",
				token,
				toolBody("create_secret", {
					app_id: app.id,
					env_type_id: envType.id,
					key,
				}),
			);
			expect(staged.status).toBe(200);
			const db = await getDB();
			const row = await db
				.selectFrom("mcp_agent_client")
				.select(["client_name"])
				.where("atrium_client_id", "=", oauthClientId)
				.executeTakeFirst();
			return row?.client_name ?? "";
		}

		expect(await nameAfter(500, "ERR_KEY")).toBe("Status Bot");
		expect(await nameAfter(401, "DENIED_KEY")).toBe("Status Bot");

		const db = await getDB();
		const hangAuthor = await db
			.selectFrom("mcp_agent_client")
			.select(["client_name"])
			.where("atrium_client_id", "=", hangId)
			.executeTakeFirst();
		expect(hangAuthor?.client_name).toBe("Fallback Bot");
		const changes = await db
			.selectFrom("mcp_change_request")
			.select("id")
			.where("org_id", "=", bound.org.id)
			.execute();
		expect(changes.length).toBeGreaterThanOrEqual(3);
		assertTokenNotForwarded(hangToken);
	});

	test("missing management config skips the client lookup and still writes", async () => {
		const bound = await seedOrg({ orgName: "No Mgmt Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const oauthClientId = `oauth-noconfig-${randomUUID()}`;
		const previousSecret = config.ATRIUM_MANAGEMENT_CLIENT_SECRET;
		config.ATRIUM_MANAGEMENT_CLIENT_SECRET = "";
		try {
			const before = outbound.length;
			const token = await signAccessToken({
				claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Offline Bot" },
				sub: "noconfig-user",
			});
			const staged = await postMcp(
				"/",
				token,
				toolBody("create_secret", {
					app_id: app.id,
					env_type_id: envType.id,
					key: "NOCONFIG_KEY",
				}),
			);
			expect(staged.status).toBe(200);
			expect(outbound.slice(before).some(call => call.url.includes("/api/clients/"))).toBe(false);
			const db = await getDB();
			const row = await db
				.selectFrom("mcp_agent_client")
				.select(["client_name"])
				.where("atrium_client_id", "=", oauthClientId)
				.executeTakeFirst();
			expect(row?.client_name).toBe("Offline Bot");
			assertTokenNotForwarded(token);
		} finally {
			config.ATRIUM_MANAGEMENT_CLIENT_SECRET = previousSecret;
		}
	});

	test("list_agent_access includes Atrium-linked clients with source and status", async () => {
		const bound = await seedOrg({ orgName: "Queue Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: bound.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Desk Agent", org_id: bound.org.id },
		});
		expect(registered.status).toBe(201);
		const dcr = (await registered.json()) as { id: string; client_id: string; client_name: string };

		const oauthClientId = `oauth-queue-${randomUUID()}`;
		clientLookup = { kind: "json", body: { name: "Pipeline Bot" } };
		autoApproveAtriumClient = false;
		const token = await signAccessToken({
			claims: { org_id: bound.org.id, client_id: oauthClientId, client_name: "Claim Bot" },
			sub: "queue-user",
		});
		const pendingCall = await postMcp("/", token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
		expect(pendingCall.status).toBe(403);
		expect(pendingCall.json?.code).toBe("AGENT_NOT_APPROVED");
		const pendingTool = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "QUEUE_KEY",
			}),
		);
		expect(pendingTool.status).toBe(403);
		expect(pendingTool.json?.code).toBe("AGENT_NOT_APPROVED");

		type AccessItem = {
			id: string;
			client_id: string;
			client_name: string;
			approval_status: string;
			kind: string;
			status: string;
			source: string;
		};
		const listed = await postMcp("/", token, toolBody("list_agent_access"));
		expect(listed.status).toBe(403);
		expect(listed.json?.code).toBe("AGENT_NOT_APPROVED");
		const admin = await testRequest("/api/mcp/agent-access", { token: bound.masterUser.token });
		expect(admin.status).toBe(200);
		const adminBody = (await admin.json()) as { queue?: string; items?: AccessItem[] };
		expect(adminBody.queue).toBe("agent_access");
		const items = adminBody.items ?? [];
		expect(items).toHaveLength(2);
		const manual = items.find(item => item.client_id === dcr.client_id);
		const linked = items.find(item => item.client_name === "Pipeline Bot");
		expect(manual).toMatchObject({
			id: dcr.id,
			client_id: dcr.client_id,
			client_name: "Desk Agent",
			approval_status: "pending",
			kind: "agent_access",
			status: "pending",
			source: "dcr",
		});
		expect(linked?.source).toBe("atrium_oauth");
		expect(linked?.approval_status).toBe("pending");
		expect(linked?.status).toBe("pending");
		expect(linked?.kind).toBe("agent_access");
		expect(linked?.client_id.startsWith("agent_")).toBe(true);
		expect(linked?.client_id).not.toBe(oauthClientId);

		const linkedId = items.find(item => item.source === "atrium_oauth")?.id ?? "";
		const approved = await testRequest(`/api/mcp/agent-access/${linkedId}/approve`, {
			method: "POST",
			token: bound.masterUser.token,
		});
		expect(approved.status).toBe(200);
		const afterApprove = (await (
			await testRequest("/api/mcp/agent-access", { token: bound.masterUser.token })
		).json()) as { items?: AccessItem[] };
		expect(afterApprove.items?.find(item => item.id === linkedId)).toMatchObject({
			approval_status: "approved",
			status: "active",
			source: "atrium_oauth",
		});
		const tools = await postMcp("/", token, { jsonrpc: "2.0", id: 3, method: "tools/list" });
		expect(tools.status).toBe(200);
		const toolNames = JSON.stringify(tools.json);
		expect(toolNames.includes("create_secret")).toBe(true);
		expect(toolNames.includes("update_secret")).toBe(false);

		const revoked = await testRequest(`/api/mcp/agent-access/${linkedId}/revoke`, {
			method: "POST",
			token: bound.masterUser.token,
		});
		expect(revoked.status).toBe(200);
		const afterRevoke = (await (
			await testRequest("/api/mcp/agent-access", { token: bound.masterUser.token })
		).json()) as { items?: AccessItem[] };
		expect(afterRevoke.items?.find(item => item.id === linkedId)).toMatchObject({
			approval_status: "revoked",
			status: "revoked",
			source: "atrium_oauth",
		});
		const dcrStill = afterRevoke.items?.find(item => item.id === dcr.id);
		expect(dcrStill).toMatchObject({
			client_name: "Desk Agent",
			approval_status: "pending",
			kind: "agent_access",
			source: "dcr",
			atrium_client_id: null,
			logo_uri: null,
			client_uri: null,
			is_cimd: false,
		});
		const revokedCall = await postMcp("/", token, { jsonrpc: "2.0", id: 4, method: "tools/list" });
		expect(revokedCall.status).toBe(403);
		expect(revokedCall.json?.code).toBe("AGENT_REVOKED");
	});

	test("a CIMD token with mcp:projects.read lists projects and is denied on create", async () => {
		const bound = await seedOrg({ orgName: "CIMD Scope Org" });
		const other = await seedOrg({ orgName: "CIMD Other Org" });
		const project = await seedApp(bound.org.id, { name: "CIMD project" });
		const cimdClientId = "https://mcp-client.example/oauth";
		const token = await signAccessToken({
			claims: {
				org_id: bound.org.id,
				client_id: cimdClientId,
				client_name: "Docs Bot",
				scope: "mcp:projects.read",
			},
			sub: "cimd-reader",
		});

		const listed = await postMcp("/", token, toolBody("list_projects"));
		expect(listed.status).toBe(200);
		expect(projectNames(listed.json)).toEqual([project.name]);

		const created = await postMcp("/", token, toolBody("create_project", { name: "Blocked" }));
		expect(created.status).toBe(403);
		expect(created.json?.code).toBe("insufficient_scope");
		expect((created.json as { scope?: string }).scope).toBe("mcp:projects.write");

		const tools = await postMcp("/", token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
		expect(tools.status).toBe(200);
		const names = toolNamesOf(tools.json);
		expect(names).toContain("list_projects");
		expect(names).not.toContain("create_project");

		const header = await postMcp("/", token, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": other.org.id,
		});
		expect(header.status).toBe(403);
		expect(header.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const args = await postMcp("/mcp", token, toolBody("list_projects", { org_id: other.org.id }));
		expect(args.status).toBe(403);
		expect(args.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const stepUp = await postMcp("/", token, toolBody("delete_project", { app_id: project.id }));
		expect(stepUp.status).toBe(403);
		expect(stepUp.json?.code).toBe("insufficient_scope");

		const elevated = await signAccessToken({
			claims: {
				org_id: bound.org.id,
				client_id: cimdClientId,
				scope: "mcp:projects.delete",
			},
			sub: "cimd-reader",
		});
		const needsStepUp = await postMcp("/", elevated, toolBody("delete_project", { app_id: project.id }));
		expect(needsStepUp.status).toBe(403);
		expect(needsStepUp.json?.code).toBe("STEP_UP_REQUIRED");
	});

	test("CIMD metadata is persisted on atrium_oauth rows and listed for MCP Agents", async () => {
		const bound = await seedOrg({ orgName: "CIMD Meta Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const cimdClientId = "https://mcp-client.example/.well-known/oauth-client";
		clientLookup = {
			kind: "json",
			body: {
				client_name: "Pipeline\u202E <b>Bot</b>",
				logo_uri: "https://mcp-client.example/logo.png",
				client_uri: "https://mcp-client.example/",
				registration_source: "cimd",
			},
		};
		const token = await signAccessToken({
			claims: {
				org_id: bound.org.id,
				client_id: cimdClientId,
				client_name: "Claim Bot",
				logo_uri: "javascript:alert(1)",
				client_uri: "http://mcp-client.example/",
				scope: "mcp:changes.write",
			},
			sub: "cimd-writer",
		});
		const staged = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "CIMD_KEY",
			}),
		);
		expect(staged.status).toBe(200);

		const admin = await testRequest("/api/mcp/agent-access", { token: bound.masterUser.token });
		expect(admin.status).toBe(200);
		const items = ((await admin.json()) as {
			items?: Array<{
				client_name?: string;
				atrium_client_id?: string | null;
				logo_uri?: string | null;
				client_uri?: string | null;
				is_cimd?: boolean;
				source?: string;
			}>;
		}).items ?? [];
		const linked = items.find(item => item.atrium_client_id === cimdClientId);
		expect(linked).toMatchObject({
			source: "atrium_oauth",
			atrium_client_id: cimdClientId,
			logo_uri: "https://mcp-client.example/logo.png",
			client_uri: "https://mcp-client.example/",
			is_cimd: true,
		});
		expect(linked?.client_name).toBe("Pipeline <b>Bot</b>");
		expect(linked?.client_name).not.toContain("\u202E");

		const db = await getDB();
		const row = await db
			.selectFrom("mcp_agent_client")
			.select(["client_name", "atrium_client_id", "oauth_logo_uri", "oauth_client_uri"])
			.where("org_id", "=", bound.org.id)
			.where("atrium_client_id", "=", cimdClientId)
			.executeTakeFirst();
		expect(row?.oauth_logo_uri).toBe("https://mcp-client.example/logo.png");
		expect(row?.oauth_client_uri).toBe("https://mcp-client.example/");
	});

	test("unsafe CIMD logo claims are dropped and DCR rows stay unmarked", async () => {
		const bound = await seedOrg({ orgName: "CIMD Unsafe Org" });
		const app = await seedApp(bound.org.id);
		const envType = await seedEnvType(bound.org.id, app.id);
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: bound.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Desk Agent", org_id: bound.org.id },
		});
		expect(registered.status).toBe(201);
		const dcr = (await registered.json()) as { id: string; client_id: string };

		const cimdClientId = "https://mcp-client.example/oauth-client";
		clientLookup = { kind: "absent" };
		const token = await signAccessToken({
			claims: {
				org_id: bound.org.id,
				client_id: cimdClientId,
				client_name: "n".repeat(140),
				logo_uri: "https://mcp-client.example/logo.svg",
				client_uri: "https://127.0.0.1/app",
				scope: "mcp:changes.write",
			},
			sub: "cimd-unsafe",
		});
		const staged = await postMcp(
			"/",
			token,
			toolBody("create_secret", {
				app_id: app.id,
				env_type_id: envType.id,
				key: "UNSAFE_KEY",
			}),
		);
		expect(staged.status).toBe(200);

		const admin = await testRequest("/api/mcp/agent-access", { token: bound.masterUser.token });
		const items = ((await admin.json()) as {
			items?: Array<{
				id?: string;
				client_name?: string;
				atrium_client_id?: string | null;
				logo_uri?: string | null;
				client_uri?: string | null;
				is_cimd?: boolean;
				source?: string;
			}>;
		}).items ?? [];
		const linked = items.find(item => item.atrium_client_id === cimdClientId);
		expect(linked).toMatchObject({
			source: "atrium_oauth",
			is_cimd: true,
			logo_uri: null,
			client_uri: null,
			atrium_client_id: cimdClientId,
		});
		expect(linked?.client_name?.length).toBe(100);
		const dcrItem = items.find(item => item.id === dcr.id);
		expect(dcrItem).toMatchObject({
			source: "dcr",
			is_cimd: false,
			atrium_client_id: null,
			logo_uri: null,
			client_uri: null,
			client_name: "Desk Agent",
		});
	});

	test("an unlinked Atrium org is rejected and the claim is not the tenant id", async () => {
		autoBindClaims = false;
		const seed = await seedOrg({ orgName: "Unlinked Org" });
		await seedApp(seed.org.id, { name: "Unlinked project" });
		const token = await signAccessToken({ claims: { org_id: seed.org.id }, sub: "unlinked-user" });
		for (const body of [initializeBody(), toolBody("check_access"), toolBody("list_projects")]) {
			const rejected = await postMcp("/mcp", token, body);
			expect(rejected.status).toBe(403);
			expect(rejected.json?.code).toBe("MCP_ORG_UNLINKED");
			expect(rejected.json?.error).toBe("This organization is not linked to a tenant");
		}
		const db = await getDB();
		const row = await db
			.selectFrom("atrium_org_link")
			.select("org_id")
			.where("org_id", "=", seed.org.id)
			.executeTakeFirst();
		expect(row).toBeUndefined();
	});

	test("a pending link is not upgraded to the tenant", async () => {
		const claim = randomUUID();
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("atrium_org_link")
			.values({
				org_id: claim,
				atrium_org_id: null,
				status: "pending",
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
		const token = await signAccessToken({ claims: { org_id: claim }, sub: "pending-link" });
		const rejected = await postMcp("/mcp", token, toolBody("check_access"));
		expect(rejected.status).toBe(403);
		expect(rejected.json?.code).toBe("MCP_ORG_UNLINKED");
		const row = await db
			.selectFrom("atrium_org_link")
			.select(["status", "atrium_org_id"])
			.where("org_id", "=", claim)
			.executeTakeFirst();
		expect(row?.status).toBe("pending");
		expect(row?.atrium_org_id).toBeNull();
	});

	test("the token Atrium org id resolves to the linked EnvSync tenant", async () => {
		const bound = await seedOrg({ orgName: "Linked Tenant" });
		const other = await seedOrg({ orgName: "Unrelated Tenant" });
		const project = await seedApp(bound.org.id, { name: "Linked project" });
		await seedApp(other.org.id, { name: "Unrelated project" });
		const atriumOrgId = `atr-${randomUUID()}`;
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("atrium_org_link")
			.values({
				org_id: bound.org.id,
				atrium_org_id: atriumOrgId,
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
		const token = await signAccessToken({ claims: { org_id: atriumOrgId }, sub: "linked-user" });
		const listed = await postMcp("/mcp", token, toolBody("list_projects"));
		expect(listed.status).toBe(200);
		expect(projectNames(listed.json)).toEqual([project.name]);

		const header = await postMcp("/mcp", token, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": other.org.id,
		});
		expect(header.status).toBe(403);
		expect(header.json?.code).toBe("MCP_ORG_FORBIDDEN");
		expect(header.json?.error).toBe("Token is bound to a different organization");

		const same = await postMcp("/", token, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": bound.org.id,
		});
		expect(same.status).toBe(200);
		expect(projectNames(same.json)).toEqual([project.name]);
	});

	test("an active member can initialize and call tools", async () => {
		const seed = await seedOrg({ orgName: "Active Member Org" });
		const token = await signAccessToken({
			claims: { org_id: seed.org.id },
			sub: seed.masterUser.authServiceId,
		});
		for (const path of ["/", "/mcp"] as const) {
			const initialized = await postMcp(path, token, initializeBody());
			expect(initialized.status).toBe(200);
			expect(initialized.json?.result?.serverInfo?.name).toBe("envsync-mcp");
			const called = await postMcp(path, token, toolBody("check_access"));
			expect(called.status).toBe(200);
			expect(toolText(called.json)).toBe("authentication successful");
		}
	});

	test("a linked member token records one org and token_vault only when it was granted", async () => {
		const seed = await seedOrg({ orgName: "Scope Member Org" });
		const without = await signAccessToken({
			claims: { org_id: seed.org.id, scope: "openid profile" },
			sub: seed.masterUser.authServiceId,
		});
		const verifiedWithout = await verifyAtriumMcpAccessToken(without);
		expect(verifiedWithout.ok).toBe(true);
		if (!verifiedWithout.ok) return;
		expect(verifiedWithout.orgId).toBe(seed.org.id);
		expect(verifiedWithout.scopes).toEqual(["openid", "profile"]);
		expect(verifiedWithout.scopes).not.toContain("token_vault");
		const initialized = await postMcp("/", without, initializeBody());
		expect(initialized.status).toBe(200);
		expect(initialized.json?.result?.serverInfo?.name).toBe("envsync-mcp");

		const granted = await signAccessToken({
			claims: { org_id: seed.org.id, scope: "openid profile token_vault" },
			sub: seed.masterUser.authServiceId,
		});
		const verifiedGranted = await verifyAtriumMcpAccessToken(granted);
		expect(verifiedGranted.ok).toBe(true);
		if (!verifiedGranted.ok) return;
		expect(verifiedGranted.orgId).toBe(seed.org.id);
		expect(verifiedGranted.scopes).toContain("token_vault");
		expect(verifiedGranted.scopes).toEqual(["openid", "profile", "token_vault"]);

		const missing = await signAccessToken({
			claims: { org_id: seed.org.id },
			sub: seed.masterUser.authServiceId,
		});
		const verifiedMissing = await verifyAtriumMcpAccessToken(missing);
		expect(verifiedMissing.ok).toBe(true);
		if (!verifiedMissing.ok) return;
		expect(verifiedMissing.scopes).toEqual([]);
		expect((await postMcp("/mcp", missing, initializeBody())).status).toBe(200);
	});

	test("an inactive member is rejected on initialize and tools/call", async () => {
		const seed = await seedOrg({ orgName: "Inactive Member Org" });
		const db = await getDB();
		await db
			.updateTable("users")
			.set({ is_active: false, updated_at: new Date() })
			.where("id", "=", seed.masterUser.id)
			.execute();
		const token = await signAccessToken({
			claims: { org_id: seed.org.id },
			sub: seed.masterUser.authServiceId,
		});
		for (const path of ["/", "/mcp"] as const) {
			for (const body of [initializeBody(), toolBody("check_access")]) {
				const rejected = await postMcp(path, token, body);
				expect(rejected.status).toBe(403);
				expect(rejected.json?.code).toBe("MCP_MEMBER_INACTIVE");
				expect(rejected.json?.error).toBe("Your access to this organization is turned off");
			}
		}
	});

	test("a non-member and a removed member are rejected", async () => {
		const seed = await seedOrg({ orgName: "Removed Member Org" });
		autoBindMembers = false;
		const stranger = await signAccessToken({
			claims: { org_id: seed.org.id },
			sub: "not-a-member",
		});
		for (const body of [initializeBody(), toolBody("list_projects")]) {
			const rejected = await postMcp("/mcp", stranger, body);
			expect(rejected.status).toBe(403);
			expect(rejected.json?.code).toBe("MCP_NOT_A_MEMBER");
			expect(rejected.json?.error).toBe("You are not a member of this organization");
		}

		autoBindMembers = true;
		const removedSub = "removed-member";
		const removedToken = await signAccessToken({
			claims: { org_id: seed.org.id },
			sub: removedSub,
		});
		expect((await postMcp("/", removedToken, initializeBody())).status).toBe(200);
		const db = await getDB();
		await db
			.deleteFrom("users")
			.where("org_id", "=", seed.org.id)
			.where("auth_service_id", "=", removedSub)
			.execute();
		autoBindMembers = false;
		for (const path of ["/", "/mcp"] as const) {
			const rejected = await postMcp(path, removedToken, toolBody("check_access"));
			expect(rejected.status).toBe(403);
			expect(rejected.json?.code).toBe("MCP_NOT_A_MEMBER");
			const initialized = await postMcp(path, removedToken, initializeBody());
			expect(initialized.status).toBe(403);
			expect(initialized.json?.code).toBe("MCP_NOT_A_MEMBER");
		}
	});

	test("a mismatched org is still forbidden for an active member", async () => {
		const bound = await seedOrg({ orgName: "Member Bound" });
		const other = await seedOrg({ orgName: "Member Other" });
		const token = await signAccessToken({
			claims: { org_id: bound.org.id },
			sub: bound.masterUser.authServiceId,
		});
		const header = await postMcp("/", token, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": other.org.id,
		});
		expect(header.status).toBe(403);
		expect(header.json?.code).toBe("MCP_ORG_FORBIDDEN");
		const args = await postMcp("/mcp", token, toolBody("check_access", { org_id: other.org.id }));
		expect(args.status).toBe(403);
		expect(args.json?.code).toBe("MCP_ORG_FORBIDDEN");
	});

	test("an approved agent token is unchanged when a member is inactive", async () => {
		const seed = await seedOrg({ orgName: "Agent Aside Org" });
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Membership agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as { id: string; client_id: string; client_secret: string };
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const accessToken = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);
		const db = await getDB();
		await db
			.updateTable("users")
			.set({ is_active: false, updated_at: new Date() })
			.where("id", "=", seed.masterUser.id)
			.execute();
		const called = await postMcp("/mcp", accessToken, toolBody("check_access"));
		expect(called.status).toBe(200);
		expect(toolText(called.json)).toBe("authentication successful");

		const atrium = await signAccessToken({
			claims: { org_id: seed.org.id },
			sub: seed.masterUser.authServiceId,
		});
		const rejected = await postMcp("/", atrium, initializeBody());
		expect(rejected.status).toBe(403);
		expect(rejected.json?.code).toBe("MCP_MEMBER_INACTIVE");
		const still = await postMcp("/", accessToken, toolBody("check_access"));
		expect(still.status).toBe(200);
	});

	test("AC-7 token_vault scope gates Token Vault tools on the main MCP server", async () => {
		const seed = await seedOrg({ orgName: "Vault Scope Org" });
		const previousVault = process.env.TOKEN_VAULT;
		process.env.TOKEN_VAULT = "on";
		try {
			const org = await OrgService.getOrg(seed.org.id);
			const metadata: Record<string, unknown> = { ...(org.metadata ?? {}) };
			metadata.token_vault_enabled = true;
			await OrgService.updateOrg(seed.org.id, { metadata });
			const sub = seed.masterUser.authServiceId;
			const without = await signAccessToken({
				claims: { org_id: seed.org.id, scope: "openid profile" },
				sub,
			});
			// Main tools are scope-guarded on every tool (DEV-165), so the token
			// that probes them carries the main MCP scopes alongside token_vault.
			const mainScopes = MCP_OAUTH_SCOPES.filter(scope => scope.startsWith("mcp:")).join(" ");
			const withScope = await signAccessToken({
				claims: { org_id: seed.org.id, scope: `openid profile token_vault ${mainScopes}` },
				sub,
			});

			for (const path of ["/", "/mcp"] as const) {
				const hidden = await postMcp(path, without, { jsonrpc: "2.0", id: 1, method: "tools/list" });
				expect(hidden.status).toBe(200);
				const hiddenNames = toolNamesOf(hidden.json);
				for (const name of MCP_TOOL_NAMES) expect(hiddenNames).toContain(name);
				for (const name of TOKEN_VAULT_TOOL_NAMES) expect(hiddenNames).not.toContain(name);

				const denied = await postMcp(path, without, toolBody("token_vault_list"), {
					Origin: "http://127.0.0.1:6274",
				});
				expect(denied.status).toBe(403);
				expect(denied.json?.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
				expect(denied.json?.error ?? "").toContain("Token Vault access");
				const header = denied.wwwAuthenticate ?? "";
				expect(header).toContain('error="insufficient_scope"');
				expect(header).toContain('scope="token_vault"');
				expect(header).toContain(path === "/mcp" ? ALIAS_RESOURCE_METADATA : ROOT_RESOURCE_METADATA);
				expect(header).not.toContain(path === "/mcp" ? ROOT_RESOURCE_METADATA : ALIAS_RESOURCE_METADATA);
				expect(denied.expose ?? "").toContain("WWW-Authenticate");

				const shown = await postMcp(path, withScope, { jsonrpc: "2.0", id: 2, method: "tools/list" });
				expect(shown.status).toBe(200);
				const shownNames = toolNamesOf(shown.json);
				for (const name of MCP_TOOL_NAMES) expect(shownNames).toContain(name);
				for (const tool of tokenVaultListedTools()) expect(shownNames).toContain(tool.name);
				expect(shownNames.includes("token_vault_exec")).toBe(tokenVaultExecEnabled());

				const called = await postMcp(path, withScope, toolBody("token_vault_list"));
				if (called.status !== 200) {
					throw new Error(`token vault call failed status=${called.status} code=${called.json?.code ?? ""}`);
				}
				const parsed = JSON.parse(toolText(called.json)) as { items?: unknown };
				expect(Array.isArray(parsed.items)).toBe(true);

				const main = await postMcp(path, withScope, toolBody("check_access"));
				expect(main.status).toBe(200);
				expect(toolText(main.json)).toBe("authentication successful");
			}

			const alias = await testRequest("/api/mcp", {
				method: "POST",
				token: without,
				body: toolBody("token_vault_read"),
			});
			expect(alias.status).toBe(403);
			expect((await alias.json()).code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
			expect(alias.headers.get("WWW-Authenticate") ?? "").toContain('error="insufficient_scope"');
			expect(alias.headers.get("WWW-Authenticate") ?? "").toContain('scope="token_vault"');
		} finally {
			if (previousVault === undefined) delete process.env.TOKEN_VAULT;
			else process.env.TOKEN_VAULT = previousVault;
		}
	});

	test("AC-2 agent token lists main tools and does not gain Token Vault tools", async () => {
		const seed = await seedOrg({ orgName: "Agent Vault Aside" });
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Vault aside agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as { id: string; client_id: string; client_secret: string };
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const accessToken = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		for (const path of ["/", "/mcp"] as const) {
			const listed = await postMcp(path, accessToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
			expect(listed.status).toBe(200);
			const names = toolNamesOf(listed.json);
			expect(names).toContain("list_projects");
			for (const name of TOKEN_VAULT_TOOL_NAMES) expect(names).not.toContain(name);

			const called = await postMcp(path, accessToken, toolBody("list_projects"));
			expect(called.status).toBe(200);

			const denied = await postMcp(path, accessToken, toolBody("token_vault_list"));
			expect(denied.status).toBe(403);
			expect(denied.json?.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
			expect(denied.wwwAuthenticate ?? "").toContain('error="insufficient_scope"');
			expect(denied.wwwAuthenticate ?? "").toContain('scope="token_vault"');
		}
	});

	test("Atrium token on the token vault alias requires token_vault", async () => {
		const seed = await seedOrg({ orgName: "Alias Scope Org" });
		const previousVault = process.env.TOKEN_VAULT;
		process.env.TOKEN_VAULT = "on";
		try {
			const org = await OrgService.getOrg(seed.org.id);
			const metadata: Record<string, unknown> = { ...(org.metadata ?? {}) };
			metadata.token_vault_enabled = true;
			await OrgService.updateOrg(seed.org.id, { metadata });
			const sub = seed.masterUser.authServiceId;
			const without = await signAccessToken({ claims: { org_id: seed.org.id }, sub });
			const withScope = await signAccessToken({
				claims: { org_id: seed.org.id, scope: "openid profile token_vault" },
				sub,
			});

			for (const path of ["/token_vault", "/token_vault/mcp"] as const) {
				for (const body of [
					{ jsonrpc: "2.0", id: 1, method: "tools/list" },
					toolBody("token_vault_list"),
				]) {
					const denied = await postMcp(path, without, body);
					expect(denied.status).toBe(403);
					expect(denied.json?.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
					const header = denied.wwwAuthenticate ?? "";
					expect(header).toContain('error="insufficient_scope"');
					expect(header).toContain('scope="token_vault"');
					expect(header).toContain("resource_metadata=");
				}

				const shown = await postMcp(path, withScope, { jsonrpc: "2.0", id: 2, method: "tools/list" });
				expect(shown.status).toBe(200);
				const names = toolNamesOf(shown.json);
				for (const tool of tokenVaultListedTools()) expect(names).toContain(tool.name);
				expect(names.includes("token_vault_exec")).toBe(tokenVaultExecEnabled());

				const called = await postMcp(path, withScope, toolBody("token_vault_list"));
				if (called.status !== 200) {
					throw new Error(`alias token vault call failed status=${called.status} code=${called.json?.code ?? ""}`);
				}
				const parsed = JSON.parse(toolText(called.json)) as { items?: unknown };
				expect(Array.isArray(parsed.items)).toBe(true);
			}

			await bindClaimIdentityForTests(without);
			await bindClaimIdentityForTests(withScope);
			const apiDenied = await testRequest("/api/token_vault/mcp", {
				method: "POST",
				token: without,
				body: { jsonrpc: "2.0", id: 3, method: "tools/list" },
			});
			expect(apiDenied.status).toBe(403);
			const apiDeniedBody = (await apiDenied.json()) as RpcBody;
			expect(apiDeniedBody.code).toBe("TOKEN_VAULT_SCOPE_REQUIRED");
			const apiHeader = apiDenied.headers.get("WWW-Authenticate") ?? "";
			expect(apiHeader).toContain('error="insufficient_scope"');
			expect(apiHeader).toContain('scope="token_vault"');
			expect(apiHeader).toContain("resource_metadata=");

			const apiCall = await testRequest("/api/token_vault/mcp", {
				method: "POST",
				token: withScope,
				body: toolBody("token_vault_list"),
			});
			expect(apiCall.status).toBe(200);
			const apiBody = (await apiCall.json()) as RpcBody;
			const apiParsed = JSON.parse(apiBody.result?.content?.[0]?.text ?? "") as { items?: unknown };
			expect(Array.isArray(apiParsed.items)).toBe(true);
		} finally {
			if (previousVault === undefined) delete process.env.TOKEN_VAULT;
			else process.env.TOKEN_VAULT = previousVault;
		}
	});

	test("agent token on the token vault alias stays on the existing auth path", async () => {
		const seed = await seedOrg({ orgName: "Alias Agent Org" });
		const enabled = await testRequest("/api/mcp/agent-dcr", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(enabled.status).toBe(200);
		const registrar = Buffer.from(
			`${config.ATRIUM_AGENT_DCR_CLIENT_ID}:${config.ATRIUM_AGENT_DCR_CLIENT_SECRET}`,
		).toString("base64");
		const registered = await testRequest("/api/mcp/oauth/register", {
			method: "POST",
			headers: { Authorization: `Basic ${registrar}` },
			body: { client_name: "Alias agent", org_id: seed.org.id },
		});
		expect(registered.status).toBe(201);
		const created = (await registered.json()) as { id: string; client_id: string; client_secret: string };
		const issued = await testRequest("/api/mcp/oauth/token", {
			method: "POST",
			body: {
				grant_type: "client_credentials",
				client_id: created.client_id,
				client_secret: created.client_secret,
			},
		});
		expect(issued.status).toBe(200);
		const accessToken = ((await issued.json()) as { access_token: string }).access_token;
		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		for (const path of ["/token_vault", "/token_vault/mcp"] as const) {
			const listed = await postMcp(path, accessToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
			expect(listed.status).toBe(401);
			expect(listed.json?.code).toBe("AUTH_INVALID");
			expect(listed.wwwAuthenticate ?? "").not.toContain("insufficient_scope");

			const called = await postMcp(path, accessToken, toolBody("token_vault_list"));
			expect(called.status).toBe(401);
			expect(called.json?.code).toBe("AUTH_INVALID");
			expect(called.wwwAuthenticate ?? "").not.toContain("insufficient_scope");
		}

		const apiListed = await testRequest("/api/token_vault/mcp", {
			method: "POST",
			token: accessToken,
			body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
		});
		expect(apiListed.status).toBe(401);
		expect(((await apiListed.json()) as RpcBody).code).toBe("AUTH_INVALID");
		expect(apiListed.headers.get("WWW-Authenticate") ?? "").not.toContain("insufficient_scope");
	});

	test("Atrium token with token_vault hides alias tools when the org vault is off", async () => {
		const seed = await seedOrg({ orgName: "Alias Vault Off" });
		const previousVault = process.env.TOKEN_VAULT;
		process.env.TOKEN_VAULT = "on";
		try {
			const sub = seed.masterUser.authServiceId;
			const token = await signAccessToken({
				claims: { org_id: seed.org.id, scope: "openid token_vault" },
				sub,
			});
			for (const path of ["/token_vault", "/token_vault/mcp"] as const) {
				const listed = await postMcp(path, token, { jsonrpc: "2.0", id: 1, method: "tools/list" });
				expect(listed.status).toBe(200);
				expect(toolNamesOf(listed.json)).toEqual([]);
				expect(listed.wwwAuthenticate ?? "").not.toContain("insufficient_scope");

				const called = await postMcp(path, token, toolBody("token_vault_list"));
				expect(called.status).toBe(403);
				expect(called.json?.code).toBe("TOKEN_VAULT_DISABLED");
				expect(called.json?.error).toBe("Token vault is disabled.");
				expect(called.wwwAuthenticate ?? "").not.toContain("insufficient_scope");
			}

			await bindClaimIdentityForTests(token);
			const apiListed = await testRequest("/api/token_vault/mcp", {
				method: "POST",
				token,
				body: { jsonrpc: "2.0", id: 2, method: "tools/list" },
			});
			expect(apiListed.status).toBe(200);
			const apiListedBody = (await apiListed.json()) as RpcBody;
			expect(toolNamesOf(apiListedBody)).toEqual([]);
			expect(apiListed.headers.get("WWW-Authenticate") ?? "").not.toContain("insufficient_scope");

			const apiCalled = await testRequest("/api/token_vault/mcp", {
				method: "POST",
				token,
				body: toolBody("token_vault_read"),
			});
			expect(apiCalled.status).toBe(403);
			const apiCalledBody = (await apiCalled.json()) as RpcBody;
			expect(apiCalledBody.code).toBe("TOKEN_VAULT_DISABLED");
			expect(apiCalled.headers.get("WWW-Authenticate") ?? "").not.toContain("insufficient_scope");
		} finally {
			if (previousVault === undefined) delete process.env.TOKEN_VAULT;
			else process.env.TOKEN_VAULT = previousVault;
		}
	});
});
