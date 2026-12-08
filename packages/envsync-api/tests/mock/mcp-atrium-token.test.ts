import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";

import { createMcpApp } from "@/app/mcp";
import {
	resetAtriumMcpAccessTokenForTests,
	setAtriumMcpAccessTokenForTests,
} from "@/services/mcp/atrium-access-token";
import { config } from "@/utils/env";

import { getDB, seedApp, seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const ISSUER = "https://auth.envsync.cloud";
const AUDIENCE = "https://mcp.envsync.cloud";
const COOLDOWN_MS = 30_000;

type RpcBody = {
	code?: string;
	error?: string;
	result?: {
		content?: Array<{ text?: string }>;
		projects?: Array<{ name?: string }>;
		protocolVersion?: string;
		serverInfo?: { name?: string; version?: string };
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
let app: Awaited<ReturnType<typeof createMcpApp>>;
let server: ReturnType<typeof Bun.serve>;
let rsaPrivate: CryptoKey;
let rsaPublicJwk: JWK;
let ecPrivate: CryptoKey;
let ecPublicJwk: JWK;
let otherPrivate: CryptoKey;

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
}) {
	const iat = input.iat ?? Math.floor(clock / 1000);
	const jwt = new SignJWT(input.claims ?? { org_id: randomUUID() })
		.setProtectedHeader({
			alg: input.alg ?? "RS256",
			kid: input.kid ?? "kid-a",
			typ: "at+jwt",
		})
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

async function postMcp(
	path: "/" | "/mcp",
	token: string,
	body: Record<string, unknown>,
	headers?: Record<string, string>,
) {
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
	};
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

function expectChallenge(wwwAuthenticate: string | null) {
	expect(wwwAuthenticate ?? "").toContain(
		'resource_metadata="https://mcp.envsync.cloud/.well-known/oauth-protected-resource"',
	);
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
			fetch(req) {
				hits.push({ authorization: req.headers.get("authorization") });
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
		config.ATRIUM_ISSUER = ISSUER;
		config.MCP_PUBLIC_BASE_URL = AUDIENCE;
		config.MCP_RESOURCE_PATH = "/";
		config.MCP_ATRIUM_ORG_CLAIM = "org_id";
		resetAtriumMcpAccessTokenForTests();
		setAtriumMcpAccessTokenForTests({
			now: () => clock,
			cooldownMs: COOLDOWN_MS,
			jwksUrl,
		});
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = requestUrl(input);
			const headers = new Headers(
				init?.headers ?? (input instanceof Request ? input.headers : undefined),
			);
			const body = typeof init?.body === "string" ? init.body : "";
			outbound.push({ url, authorization: headers.get("authorization"), body });
			return originalFetch(input, init);
		}) as typeof fetch;
	});

	afterEach(() => {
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
		setAtriumMcpAccessTokenForTests({ now: () => clock, cooldownMs: COOLDOWN_MS, jwksUrl });
		const esCall = await postMcp("/mcp", esToken, toolBody("check_access"));
		expect(esCall.status).toBe(200);
		expect(toolText(esCall.json)).toBe("authentication successful");
		assertBodyOmitsToken(esCall.json, esToken);
		assertTokenNotForwarded(token);
		assertTokenNotForwarded(esToken);
		expect(hits.length).toBeGreaterThan(0);
		expect(hits.every(hit => !hit.authorization)).toBe(true);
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

		const approved = await testRequest(`/api/mcp/agent-access/${created.id}/approve`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(approved.status).toBe(200);

		for (const path of ["/", "/mcp"] as const) {
			const called = await postMcp(path, accessToken, toolBody("list_projects"));
			expect(called.status).toBe(200);
			const names = (called.json?.result?.projects ?? []).map(item => item.name);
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
			expect(initialized.status).toBe(404);
			expect(initialized.json?.code).toBe("MCP_METHOD");
		}

		const switched = await postMcp("/", accessToken, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": other.org.id,
		});
		expect(switched.status).toBe(200);
		expect((switched.json?.result?.projects ?? []).map(item => item.name)).toContain(project.name);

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
			const names = (listed.json?.result?.projects ?? []).map(item => item.name);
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
		expect((sameHeader.json?.result?.projects ?? []).map(item => item.name)).toEqual([
			boundProject.name,
		]);

		const stillBound = await postMcp("/", token, toolBody("list_projects"));
		expect(stillBound.status).toBe(200);
		expect((stillBound.json?.result?.projects ?? []).map(item => item.name)).toEqual([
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
		expect((listedA.json?.result?.projects ?? []).map(item => item.name)).toEqual(["Project A"]);

		const tokenB = await signAccessToken({ claims: { org_id: second.org.id }, sub });
		const listedB = await postMcp("/mcp", tokenB, toolBody("list_projects"));
		expect(listedB.status).toBe(200);
		expect((listedB.json?.result?.projects ?? []).map(item => item.name)).toEqual(["Project B"]);

		const switchOnB = await postMcp("/mcp", tokenB, toolBody("list_projects"), {
			"X-EnvSync-Org-Id": first.org.id,
		});
		expect(switchOnB.status).toBe(403);
		expect(switchOnB.json?.code).toBe("MCP_ORG_FORBIDDEN");

		const stillA = await postMcp("/", tokenA, toolBody("list_projects"));
		expect(stillA.status).toBe(200);
		expect((stillA.json?.result?.projects ?? []).map(item => item.name)).toEqual(["Project A"]);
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
		expect((listed.json?.result?.projects ?? []).map(item => item.name)).toEqual(["Claim project"]);
		const missing = await signAccessToken({
			claims: { org_id: bound.org.id },
			sub: "claim-user",
		});
		const rejected = await postMcp("/mcp", missing, initializeBody());
		expect(rejected.status).toBe(401);
		expect(rejected.json?.code).toBe("AGENT_AUTH_REJECTED");
	});
});
