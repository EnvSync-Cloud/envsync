import { afterEach, describe, expect, test } from "bun:test";

import { setBrokerFetchForTests } from "@/services/broker/broker.service";

import { getDB, seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

const KEY = Buffer.alloc(32, 4).toString("base64");

afterEach(() => {
	setBrokerFetchForTests(null);
	delete process.env.ENVSYNC_BROKER_DATA_KEY;
});

describe("broker direct call", () => {
	test("attaches the sealed credential on the upstream request and keeps it out of the log", async () => {
		process.env.ENVSYNC_BROKER_DATA_KEY = KEY;
		const seed = await seedOrg({ orgName: "Broker Org" });
		const secret = `sk-broker-${seed.org.id}`;
		let seenAuthorization = "";
		setBrokerFetchForTests(async () => new Response(JSON.stringify({ ok: true, secret }), {
			status: 200,
			headers: { "content-type": "application/json" },
		}));

		const created = await testRequest("/api/broker/services", {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "Docs API",
				kind: "http",
				base_url: "https://docs.example/v1",
				auth_type: "bearer",
				credential: secret,
				auth_group: "Engineering",
			},
		});
		expect(created.status).toBe(201);
		const service = await created.json() as { id: string; credential_hint: string };
		expect(JSON.stringify(service).includes(secret)).toBe(false);
		expect(service.credential_hint).toBe(secret.slice(-4));

		const session = await testRequest("/api/broker/sessions", {
			method: "POST",
			token: seed.masterUser.token,
			body: { service_ids: [service.id], ttl_seconds: 600, label: "dana" },
		});
		expect(session.status).toBe(201);
		const opened = await session.json() as { token: string; session_id: string };
		expect(opened.token.startsWith("evb_")).toBe(true);

		setBrokerFetchForTests(async (_url, init) => {
			seenAuthorization = new Headers(init?.headers).get("authorization") ?? "";
			return new Response(JSON.stringify({ ok: true }), { status: 201 });
		});
		const called = await testRequest("/api/broker/call", {
			method: "POST",
			token: opened.token,
			body: {
				service_id: service.id,
				method: "POST",
				path: "/items",
				body: { name: "widget" },
			},
		});
		expect(called.status).toBe(200);
		expect(seenAuthorization).toBe(`Bearer ${secret}`);
		const callBody = await called.json() as { upstream_status: number; body: { ok: boolean } };
		expect(callBody.upstream_status).toBe(201);
		expect(callBody.body.ok).toBe(true);

		const db = await getDB();
		const logs = await db
			.selectFrom("broker_call_log")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.execute();
		expect(logs.length).toBeGreaterThan(0);
		expect(JSON.stringify(logs).includes(secret)).toBe(false);
		expect(logs.some(row => row.decision === "allowed" && row.reason === "Engineering → Docs API")).toBe(true);
	});

	test("a step-up service denies the call until a manager confirms the session", async () => {
		process.env.ENVSYNC_BROKER_DATA_KEY = KEY;
		const seed = await seedOrg({ orgName: "Step Up Org" });
		setBrokerFetchForTests(async () => new Response("{}", { status: 200 }));
		const created = await testRequest("/api/broker/services", {
			method: "POST",
			token: seed.masterUser.token,
			body: {
				name: "Guarded",
				kind: "http",
				base_url: "https://guarded.example",
				auth_type: "header",
				header_name: "x-api-key",
				credential: "guard-secret",
				step_up_required: true,
			},
		});
		expect(created.status).toBe(201);
		const service = await created.json() as { id: string };
		const session = await testRequest("/api/broker/sessions", {
			method: "POST",
			token: seed.masterUser.token,
			body: { service_ids: [service.id] },
		});
		const opened = await session.json() as { token: string; session_id: string };
		const denied = await testRequest("/api/broker/call", {
			method: "POST",
			token: opened.token,
			body: { service_id: service.id, method: "GET", path: "/status" },
		});
		expect(denied.status).toBe(403);
		expect((await denied.json()).code).toBe("STEP_UP_REQUIRED");

		const confirmed = await testRequest(`/api/broker/sessions/${opened.session_id}/step-up`, {
			method: "POST",
			token: seed.masterUser.token,
		});
		expect(confirmed.status).toBe(200);

		let header = "";
		setBrokerFetchForTests(async (_url, init) => {
			header = new Headers(init?.headers).get("x-api-key") ?? "";
			return new Response("{}", { status: 204 });
		});
		const allowed = await testRequest("/api/broker/call", {
			method: "POST",
			token: opened.token,
			body: { service_id: service.id, method: "GET", path: "/status" },
		});
		expect(allowed.status).toBe(200);
		expect(header).toBe("guard-secret");
		expect(JSON.stringify(await allowed.json()).includes("guard-secret")).toBe(false);
	});
});
