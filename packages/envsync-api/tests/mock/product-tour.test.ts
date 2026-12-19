import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { DB } from "@/libs/db";
import {
	FlagCatalogueUnavailableError,
	HttpFlagsmithClient,
	StaticServerKeyProvider,
	type FlagEvaluation,
	type FlagsmithClient,
} from "@/services/feature-flags.client";
import { FeatureFlagsService, FeatureFlagsTestOverrides } from "@/services/feature-flags.service";
import { cleanupDB, seedOrg, seedUser } from "../helpers/db";
import { testRequest } from "../helpers/request";

let seed: Awaited<ReturnType<typeof seedOrg>>;
let adminUser: Awaited<ReturnType<typeof seedUser>>;
let viewerUser: Awaited<ReturnType<typeof seedUser>>;
const seenIdentities: string[] = [];

/** In-memory Flagsmith. Production uses HttpFlagsmithClient; tests use the same service seam. */
function tourFlags(mode: true | false | "missing" | "down"): FlagsmithClient {
	return {
		listFlags: async () => {
			if (mode === "down") throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
			return [];
		},
		evaluateIdentity: async (identityId: string) => {
			seenIdentities.push(identityId);
			if (mode === "down") throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
			if (mode === "missing") return {};
			const flags: Record<string, FlagEvaluation> = {
				product_tour: { enabled: mode, variant: null, defaulted: false },
			};
			return flags;
		},
	};
}

function installTourFlags(mode: true | false | "missing" | "down") {
	seenIdentities.length = 0;
	FeatureFlagsTestOverrides.client = tourFlags(mode);
	FeatureFlagsTestOverrides.capture = null;
	FeatureFlagsService.resetForTests();
}

beforeAll(async () => {
	seed = await seedOrg();
	adminUser = await seedUser(seed.org.id, seed.roles.master.id, { fullName: "Ada Admin" });
	viewerUser = await seedUser(seed.org.id, seed.roles.viewer.id, { fullName: "Vic Viewer" });
});

beforeEach(() => {
	installTourFlags(true);
});

afterEach(() => {
	FeatureFlagsTestOverrides.client = null;
	FeatureFlagsTestOverrides.capture = null;
	FeatureFlagsService.resetForTests();
});

afterAll(async () => {
	FeatureFlagsTestOverrides.client = null;
	FeatureFlagsTestOverrides.capture = null;
	FeatureFlagsService.resetForTests();
	await cleanupDB();
});

function state(token?: string) {
	return testRequest("/api/product_tour", { token });
}

function record(event: string, token?: string) {
	return testRequest("/api/product_tour/event", {
		method: "POST",
		token,
		body: { event },
	});
}

describe("product tour routes", () => {
	test("requires authentication", async () => {
		expect((await state()).status).toBe(401);
		expect((await record("started")).status).toBe(401);
	});

	test("reports a fresh state for a new admin", async () => {
		const response = await state(adminUser.token);
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.enabled).toBe(true);
		expect(body.status).toBe("none");
		expect(body.auto_start).toBe(true);
		expect(body.started_at).toBeNull();
		expect(body.completed_at).toBeNull();
		expect(seenIdentities).toContain(seed.org.id);
		expect(seenIdentities.some(identityId => identityId.includes(adminUser.id))).toBe(false);
	});

	test("lists every tour step and skips steps for features the org lacks", async () => {
		const body = await (await state(adminUser.token)).json();
		expect(body.steps.map((step: { id: string }) => step.id)).toEqual([
			"projects",
			"environments",
			"secrets",
			"agent-vault",
			"ai-gateway",
			"settings",
		]);
		const byId = Object.fromEntries(
			body.steps.map((step: { id: string; available: boolean }) => [step.id, step.available]),
		);
		expect(byId.projects).toBe(true);
		expect(byId.environments).toBe(true);
		expect(byId.secrets).toBe(true);
		expect(byId.settings).toBe(true);
		// Outside production the suite ceiling includes Agent Vault.
		// AI Gateway is not part of that ceiling.
		expect(byId["agent-vault"]).toBe(true);
		expect(byId["ai-gateway"]).toBe(false);
	});

	test("does not auto-start for members who are not admins", async () => {
		const body = await (await state(viewerUser.token)).json();
		expect(body.auto_start).toBe(false);
	});

	test("does not auto-start for existing accounts", async () => {
		const db = await DB.getInstance();
		const staleUser = await seedUser(seed.org.id, seed.roles.master.id, { fullName: "Pat Existing" });
		await db
			.updateTable("users")
			.set({ created_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) })
			.where("id", "=", staleUser.id)
			.execute();

		const body = await (await state(staleUser.token)).json();
		expect(body.auto_start).toBe(false);
	});

	test("saves skip, finish and dismiss server-side and honours them in a later session", async () => {
		const skippedUser = await seedUser(seed.org.id, seed.roles.master.id);
		const finishedUser = await seedUser(seed.org.id, seed.roles.master.id);
		const dismissedUser = await seedUser(seed.org.id, seed.roles.master.id);

		expect((await (await record("started", skippedUser.token)).json()).status).toBe("started");
		const skipped = await (await record("skipped", skippedUser.token)).json();
		expect(skipped.status).toBe("skipped");
		expect(skipped.skipped_at).not.toBeNull();
		expect(skipped.auto_start).toBe(false);

		const finished = await (await record("completed", finishedUser.token)).json();
		expect(finished.status).toBe("completed");
		expect(finished.completed_at).not.toBeNull();

		const dismissed = await (await record("dismissed", dismissedUser.token)).json();
		expect(dismissed.status).toBe("dismissed");
		expect(dismissed.dismissed_at).not.toBeNull();

		// A second session (any later request) reads the same per-user state.
		for (const [token, status] of [
			[skippedUser.token, "skipped"],
			[finishedUser.token, "completed"],
			[dismissedUser.token, "dismissed"],
		] as const) {
			const later = await (await state(token)).json();
			expect(later.status).toBe(status);
			expect(later.auto_start).toBe(false);
		}
	});

	test("a replay never turns the auto-start back on", async () => {
		const user = await seedUser(seed.org.id, seed.roles.master.id);
		await record("completed", user.token);

		const replay = await (await record("started", user.token)).json();
		expect(replay.status).toBe("completed");
		expect(replay.auto_start).toBe(false);

		const reload = await (await state(user.token)).json();
		expect(reload.status).toBe("completed");
		expect(reload.auto_start).toBe(false);
	});

	test("terminal tour status is not replaced", async () => {
		const user = await seedUser(seed.org.id, seed.roles.master.id);
		const finished = await (await record("completed", user.token)).json();
		expect(finished.status).toBe("completed");
		expect(finished.completed_at).not.toBeNull();

		// A later skip or dismiss never overwrites the terminal status.
		const afterSkip = await (await record("skipped", user.token)).json();
		expect(afterSkip.status).toBe("completed");
		expect(afterSkip.skipped_at).toBeNull();

		const afterDismiss = await (await record("dismissed", user.token)).json();
		expect(afterDismiss.status).toBe("completed");
		expect(afterDismiss.dismissed_at).toBeNull();

		// Any other terminal pair is frozen the same way.
		const skippedUser = await seedUser(seed.org.id, seed.roles.master.id);
		await record("skipped", skippedUser.token);
		const dismissAfterSkip = await (await record("dismissed", skippedUser.token)).json();
		expect(dismissAfterSkip.status).toBe("skipped");
		expect(dismissAfterSkip.dismissed_at).toBeNull();

		const reloaded = await (await state(user.token)).json();
		expect(reloaded.status).toBe("completed");
	});

	test("rejects an unknown event", async () => {
		const response = await record("exploded", adminUser.token);
		expect(response.status).toBe(400);
	});

	test("reads product_tour from the Flagsmith identity document", async () => {
		const onUser = await seedUser(seed.org.id, seed.roles.master.id);
		const sameOrgUser = await seedUser(seed.org.id, seed.roles.master.id);
		const other = await seedOrg({ orgName: "Tour Other Org" });
		const otherUser = await seedUser(other.org.id, other.roles.master.id);
		const identifiers: string[] = [];
		const server = Bun.serve({
			port: 0,
			fetch(request) {
				const url = new URL(request.url);
				if (!url.pathname.endsWith("/identities/")) {
					return new Response("not found", { status: 404 });
				}
				const identifier = url.searchParams.get("identifier") ?? "";
				identifiers.push(identifier);
				const enabled = identifier === seed.org.id;
				return Response.json({
					identifier,
					flags: [
						{
							feature: { name: "product_tour", type: "STANDARD" },
							enabled,
							// Remote config must not decide the boolean.
							feature_state_value: "true",
						},
					],
				});
			},
		});
		FeatureFlagsTestOverrides.client = new HttpFlagsmithClient(
			new StaticServerKeyProvider("test-flagsmith-server-key"),
			`http://127.0.0.1:${server.port}`,
			1500,
		);
		FeatureFlagsService.resetForTests();
		try {
			const on = await (await state(onUser.token)).json();
			expect(on.enabled).toBe(true);
			expect(on.auto_start).toBe(true);

			const sameOrg = await (await state(sameOrgUser.token)).json();
			expect(sameOrg.enabled).toBe(true);
			expect(sameOrg.auto_start).toBe(true);

			const off = await (await state(otherUser.token)).json();
			expect(off.enabled).toBe(false);
			expect(off.auto_start).toBe(false);

			expect(identifiers).toContain(seed.org.id);
			expect(identifiers).toContain(other.org.id);
			expect(identifiers.some(identifier => identifier.includes(onUser.id) || identifier.includes(sameOrgUser.id) || identifier.includes(otherUser.id))).toBe(false);
		} finally {
			server.stop(true);
		}
	});

	test("an off identity flag does not enable the tour", async () => {
		installTourFlags(false);
		const user = await seedUser(seed.org.id, seed.roles.master.id);
		const body = await (await state(user.token)).json();
		expect(body.enabled).toBe(false);
		expect(body.auto_start).toBe(false);
		expect(body.status).toBe("none");
	});

	test("a missing flag or an unreachable Flagsmith fails closed", async () => {
		const missingUser = await seedUser(seed.org.id, seed.roles.master.id);
		installTourFlags("missing");
		const missing = await (await state(missingUser.token)).json();
		expect(missing.enabled).toBe(false);
		expect(missing.auto_start).toBe(false);

		const downUser = await seedUser(seed.org.id, seed.roles.master.id);
		installTourFlags("down");
		const down = await (await state(downUser.token)).json();
		expect(down.enabled).toBe(false);
		expect(down.auto_start).toBe(false);

		const unconfiguredUser = await seedUser(seed.org.id, seed.roles.master.id);
		FeatureFlagsTestOverrides.client = null;
		FeatureFlagsService.resetForTests();
		const unconfigured = await (await state(unconfiguredUser.token)).json();
		expect(unconfigured.enabled).toBe(false);
		expect(unconfigured.auto_start).toBe(false);
	});
});
