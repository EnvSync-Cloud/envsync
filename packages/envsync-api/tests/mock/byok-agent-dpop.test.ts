import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
	calculateJwkThumbprint,
	exportJWK,
	generateKeyPair,
	SignJWT,
	type JWK,
	type JWTHeaderParameters,
} from "jose";

import { signTestJwt, verifySignedTestJwt } from "../helpers/signed-jwt";

// The shared preload accepts any string that starts with "test-token-".
// This suite presents a signed session JWT, so verification has to return its claims.
mock.module("@/helpers/jwt", () => ({
	verifyJWTToken: verifySignedTestJwt,
}));

import { useProofReplayForTests } from "@/helpers/dpop";
import { AppError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { config } from "@/utils/env";
import { seedOrg, type SeedOrgResult } from "../helpers/db";
import { testRequest, type TestResponse } from "../helpers/request";

function isolatedReplay() {
	const seen = new Set<string>();
	return {
		async claim(jti: string) {
			if (seen.has(jti)) {
				throw new AppError("DPoP proof was already used", 401, "DPOP_REPLAYED");
			}
			seen.add(jti);
		},
	};
}

type Device = {
	privateKey: CryptoKey;
	jwk: JWK;
	jkt: string;
};

async function deviceKey(): Promise<Device> {
	const { privateKey, publicKey } = await generateKeyPair("ES256", { extractable: true });
	const jwk = await exportJWK(publicKey);
	const jkt = await calculateJwkThumbprint(jwk, "sha256");
	return { privateKey, jwk, jkt };
}

async function webSessionToken(sub: string, jkt: string) {
	return signTestJwt(sub, {
		client_id: config.ATRIUM_WEB_CLIENT_ID,
		cnf: { jkt },
	});
}

async function dpopProof(input: {
	device: Device;
	method: string;
	path: string;
	accessToken: string;
	jti?: string;
}) {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(input.accessToken),
	);
	return new SignJWT({
		htm: input.method,
		htu: `http://localhost${input.path}`,
		jti: input.jti ?? crypto.randomUUID(),
		ath: Buffer.from(digest).toString("base64url"),
	})
		.setProtectedHeader({
			alg: "ES256",
			typ: "dpop+jwt",
			jwk: input.device.jwk as JWTHeaderParameters["jwk"],
		})
		.setIssuedAt()
		.sign(input.device.privateKey);
}

async function registerDevice(seed: SeedOrgResult, device: Device) {
	const db = await DB.getInstance();
	await db
		.insertInto("session_devices")
		.values({
			id: randomUUID(),
			directory_user_id: seed.masterUser.authServiceId,
			user_id: seed.masterUser.id,
			client_id: config.ATRIUM_WEB_CLIENT_ID,
			jkt: device.jkt,
			label: "Browser",
			created_at: new Date(),
			last_used_at: new Date(),
			revoked_at: null,
			approval_status: "active",
		})
		.execute();
}

async function authed(
	path: string,
	method: string,
	token: string,
	device: Device,
	proof?: string,
): Promise<TestResponse> {
	const signed =
		proof ??
		(await dpopProof({
			device,
			method,
			path,
			accessToken: token,
		}));
	return testRequest(path, {
		method,
		body: method === "GET" ? undefined : {},
		headers: {
			Authorization: `DPoP ${token}`,
			DPoP: signed,
		},
	});
}

async function expectHandler(res: TestResponse) {
	const body = (await res.json()) as { code?: string; error?: string };
	if (res.status === 401 || body.code === "DPOP_REPLAYED") {
		throw new Error(`handler was not reached: ${res.status} ${JSON.stringify(body)}`);
	}
	return body;
}

describe("BYOK agent DPoP on the mounted API", () => {
	let seed: SeedOrgResult;
	let device: Device;
	let token: string;

	beforeEach(async () => {
		useProofReplayForTests(isolatedReplay());
		seed = await seedOrg({ orgName: "BYOK DPoP" });
		device = await deviceKey();
		await registerDevice(seed, device);
		token = await webSessionToken(seed.masterUser.authServiceId, device.jkt);
	});

	test("a fresh proof reaches probe, context, and conversations once", async () => {
		const probe = await authed("/api/ai/agent/probe", "POST", token, device);
		const probeBody = await expectHandler(probe);
		expect(probe.status).toBe(409);
		expect(probeBody.code).toBe("no_key");

		const context = await authed("/api/ai/agent/context", "GET", token, device);
		const contextBody = await expectHandler(context);
		expect(context.status).toBe(200);
		expect(contextBody).toHaveProperty("gateways");

		const conversations = await authed("/api/ai/agent/conversations", "GET", token, device);
		const conversationsBody = await expectHandler(conversations);
		expect(conversations.status).toBe(200);
		expect(conversationsBody).toHaveProperty("conversations");
	});

	test("unauthenticated agent routes are rejected", async () => {
		const probe = await testRequest("/api/ai/agent/probe", { method: "POST", body: {} });
		expect(probe.status).toBe(401);
		expect((await probe.json()).code).toBe("AUTH_MISSING");

		const conversations = await testRequest("/api/ai/agent/conversations");
		expect(conversations.status).toBe(401);
		expect((await conversations.json()).code).toBe("AUTH_MISSING");
	});

	test("a replayed proof is rejected", async () => {
		const proof = await dpopProof({
			device,
			method: "POST",
			path: "/api/ai/agent/probe",
			accessToken: token,
			jti: crypto.randomUUID(),
		});

		const first = await authed("/api/ai/agent/probe", "POST", token, device, proof);
		const firstBody = await expectHandler(first);
		expect(first.status).toBe(409);
		expect(firstBody.code).toBe("no_key");

		const replay = await authed("/api/ai/agent/probe", "POST", token, device, proof);
		expect(replay.status).toBe(401);
		expect((await replay.json()).code).toBe("DPOP_REPLAYED");
	});
});
