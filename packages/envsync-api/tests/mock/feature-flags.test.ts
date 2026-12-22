import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { safeFlagsmithAdminUrl } from "@/controllers/feature_flag.controller";
import { featureFlagsResponseSchema } from "@/validators/feature_flag.validator";
import {
	FlagCatalogueUnavailableError,
	HttpFlagsmithClient,
	StaticServerKeyProvider,
	parseIdentityEvaluations,
	parseKeyEnvelope,
	toFlagDefinition,
	type FlagDefinition,
	type FlagEvaluation,
	type FlagIdentity,
	type FlagsmithClient,
} from "@/services/feature-flags.client";
import {
	FEATURE_FLAG_EXPOSURE_EVENT,
	FeatureFlagsService,
	FeatureFlagsTestOverrides,
	featureFlagExposureProperties,
	identityIdFor,
	pickVariant,
} from "@/services/feature-flags.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { EntitlementService } from "@/services/entitlement.service";
import { IdentityTraitTestOverrides } from "@/services/flagsmith-identity-traits";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";

import { testRequest } from "../helpers/request";
import { seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";

const SERVER_KEY = "sm2-server-key-8f3c1a7d-sentinel";

const BOOLEAN_ON: FlagDefinition = {
	key: "ui.new-dashboard",
	name: "New dashboard",
	description: "Shows the redesigned dashboard.",
	enabled: true,
	kind: "boolean",
	variants: [],
	default_variant: null,
};

const BOOLEAN_OFF: FlagDefinition = {
	key: "ui.legacy-banner",
	name: "Legacy banner",
	description: "Shows the legacy banner.",
	enabled: false,
	kind: "boolean",
	variants: [],
	default_variant: null,
};

const MULTIVARIATE: FlagDefinition = {
	key: "experiment.onboarding-copy",
	name: "Onboarding copy experiment",
	description: "Three onboarding copy variants.",
	enabled: true,
	kind: "multivariate",
	variants: [
		{ name: "control", weight: 40 },
		{ name: "variant-a", weight: 30 },
		{ name: "variant-b", weight: 30 },
	],
	default_variant: "control",
};

const CATALOGUE = [BOOLEAN_ON, BOOLEAN_OFF, MULTIVARIATE];

function stubClient(flags: FlagDefinition[]): FlagsmithClient {
	return { listFlags: async () => flags };
}

function failingClient(): FlagsmithClient {
	return {
		listFlags: async () => {
			throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
		},
	};
}

function hangingClient(): FlagsmithClient {
	return { listFlags: () => new Promise<FlagDefinition[]>(() => {}) };
}

function identity(orgId: string, userId: string): FlagIdentity {
	return { orgId, userId };
}

/** Finds an org that lands on `variant`. The evaluation key is the org id. */
function identityForVariant(variant: string): FlagIdentity {
	for (let index = 0; index < 10_000; index++) {
		const candidate = identity(`org-variant-${index}`, "user-fixed");
		if (pickVariant(MULTIVARIATE, identityIdFor(candidate)) === variant) {
			return candidate;
		}
	}
	throw new Error(`no identity found for variant ${variant}`);
}

let seed: SeedOrgResult;
let viewerToken: string;

beforeAll(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
	});

	const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
	viewerToken = viewer.token;
	setupUserOrgTuples(viewer.id, seed.org.id, { can_view: true });
});

beforeEach(() => {
	FeatureFlagsService.resetForTests();
	FeatureFlagsTestOverrides.client = null;
	FeatureFlagsTestOverrides.capture = null;
});

afterEach(() => {
	FeatureFlagsTestOverrides.client = null;
	FeatureFlagsTestOverrides.capture = null;
	IdentityTraitTestOverrides.resolve = null;
	OrgFeatureGrantService.clearTestOverrides();
	EntitlementService.clearTestOverrides();
	EntitlementService.clearCache();
	EditionPolicyService.clearTestOverrides();
});

afterAll(() => {
	FeatureFlagsTestOverrides.client = null;
	FeatureFlagsTestOverrides.capture = null;
});

describe("FeatureFlagsService (FLG-AC-3)", () => {
	test("returns the right value per org and user for a boolean flag, on and off", async () => {
		const service = new FeatureFlagsService(stubClient(CATALOGUE));
		const caller = identity(seed.org.id, seed.masterUser.id);

		const { flags, degraded } = await service.evaluateFlags(caller);

		expect(degraded).toBe(false);
		expect(flags["ui.new-dashboard"]).toEqual({ enabled: true, variant: null, defaulted: false });
		expect(flags["ui.legacy-banner"]).toEqual({ enabled: false, variant: null, defaulted: false });
	});

	test("returns each variant of a multivariate flag for the matching identity", async () => {
		const service = new FeatureFlagsService(stubClient(CATALOGUE));

		for (const variant of ["control", "variant-a", "variant-b"]) {
			const caller = identityForVariant(variant);
			const evaluation = await service.evaluateFlag(MULTIVARIATE.key, caller);
			expect(evaluation).toMatchObject({ enabled: true, variant, defaulted: false });
		}
	});

	test("two users in one org share one evaluation", async () => {
		const service = new FeatureFlagsService(stubClient(CATALOGUE));
		const first = identity(seed.org.id, "user-a");
		const second = identity(seed.org.id, "user-b");

		const firstResult = await service.evaluateFlag(MULTIVARIATE.key, first);
		const secondResult = await service.evaluateFlag(MULTIVARIATE.key, second);
		const firstAgain = await service.evaluateFlag(MULTIVARIATE.key, first);

		expect(identityIdFor(first)).toBe(seed.org.id);
		expect(identityIdFor(second)).toBe(seed.org.id);
		expect(firstResult.variant).toBe(pickVariant(MULTIVARIATE, seed.org.id));
		expect(secondResult.variant).toBe(firstResult.variant);
		expect(firstAgain.variant).toBe(firstResult.variant);
	});

	test("the same org always gets the same variant, and 1000 orgs split within tolerance (FLG-AC-6)", async () => {
		// Offline bucketing for the legacy weighted catalogue. Production uses Flagsmith's identity endpoint.
		const service = new FeatureFlagsService(stubClient([MULTIVARIATE]));
		const counts: Record<string, number> = {};

		for (let index = 0; index < 1000; index++) {
			const caller = identity(`synthetic-org-${index}`, "same-user");
			const first = await service.evaluateFlag(MULTIVARIATE.key, caller);
			const repeat = await service.evaluateFlag(MULTIVARIATE.key, caller);
			expect(repeat.variant).toBe(first.variant);
			counts[first.variant as string] = (counts[first.variant as string] ?? 0) + 1;
		}

		// Target split 40 / 30 / 30, tolerance 5 percentage points.
		expect(counts.control / 10).toBeGreaterThanOrEqual(35);
		expect(counts.control / 10).toBeLessThanOrEqual(45);
		expect(counts["variant-a"] / 10).toBeGreaterThanOrEqual(25);
		expect(counts["variant-a"] / 10).toBeLessThanOrEqual(35);
		expect(counts["variant-b"] / 10).toBeGreaterThanOrEqual(25);
		expect(counts["variant-b"] / 10).toBeLessThanOrEqual(35);
	});
});

describe("exposure events (FLG-AC-6)", () => {
	test("sends one exposure per assigned variant with the flag key and variant, and no email or secret", async () => {
		const events: Array<{ event: string; distinctId: string; orgId?: string; properties?: Record<string, string | number | boolean | null> }> = [];
		FeatureFlagsTestOverrides.capture = input => events.push(input);

		const service = new FeatureFlagsService(stubClient([MULTIVARIATE]));
		const caller = identityForVariant("variant-a");

		await service.evaluateFlags(caller);
		await service.evaluateFlags(caller);

		expect(events.length).toBe(1);
		expect(events[0].event).toBe(FEATURE_FLAG_EXPOSURE_EVENT);
		expect(events[0].distinctId).toBe(caller.userId);
		expect(events[0].orgId).toBe(caller.orgId);

		const properties = events[0].properties ?? {};
		expect(properties.flag_key).toBe(MULTIVARIATE.key);
		expect(properties.variant).toBe("variant-a");

		const serialized = JSON.stringify(events);
		expect(serialized.toLowerCase().includes("email")).toBe(false);
		expect(serialized.includes(SERVER_KEY)).toBe(false);
		expect(serialized.includes("secret")).toBe(false);
	});

	test("boolean flags never emit an exposure", async () => {
		const events: unknown[] = [];
		FeatureFlagsTestOverrides.capture = input => events.push(input);

		const service = new FeatureFlagsService(stubClient([BOOLEAN_ON, BOOLEAN_OFF]));
		await service.evaluateFlags(identity(seed.org.id, seed.masterUser.id));

		expect(events.length).toBe(0);
		expect(featureFlagExposureProperties(MULTIVARIATE, { enabled: true, variant: "control", defaulted: false })).toEqual({
			flag_key: MULTIVARIATE.key,
			variant: "control",
			flag_kind: "multivariate",
			degraded: false,
		});
	});
});

describe("fail safe (FLG-AC-5)", () => {
	test("flagsmith outage defaults flags off", async () => {
		const caller = identity(seed.org.id, seed.masterUser.id);
		let calls = 0;
		const flaky: FlagsmithClient = {
			listFlags: async () => {
				throw new FlagCatalogueUnavailableError("catalogue must not decide evaluation");
			},
			evaluateIdentity: async () => {
				calls += 1;
				if (calls === 1) {
					return {
						"ui.new-dashboard": { enabled: true, variant: null, defaulted: false },
						product_tour: { enabled: true, variant: "on", defaulted: false },
					};
				}
				throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
			},
		};
		const service = new FeatureFlagsService(flaky);
		const started = Date.now();
		await service.evaluateFlags(caller);
		service.expireCatalogueForTests();
		const { flags, degraded } = await service.evaluateFlags(caller);
		const tour = await service.evaluateFlag("product_tour", caller);

		expect(degraded).toBe(true);
		expect(flags["ui.new-dashboard"]).toEqual({ enabled: false, variant: null, defaulted: true });
		expect(flags.product_tour).toEqual({ enabled: false, variant: null, defaulted: true });
		expect(tour).toEqual({ enabled: false, variant: null, defaulted: true, degraded: true });
		expect(Date.now() - started).toBeLessThan(2000);

		const unknown = new FeatureFlagsService(failingClient());
		const empty = await unknown.evaluateFlags(caller);
		expect(empty).toEqual({ flags: {}, degraded: true });
		expect(Date.now() - started).toBeLessThan(2000);
	});

	test("an unreachable Flagsmith returns defaults quickly and keeps the API working", async () => {
		const service = new FeatureFlagsService(failingClient());
		const started = Date.now();

		const { flags, degraded } = await service.evaluateFlags(identity(seed.org.id, seed.masterUser.id));
		const elapsed = Date.now() - started;

		expect(degraded).toBe(true);
		expect(flags).toEqual({});
		expect(elapsed).toBeLessThan(2000);
	});

	test("a hung Flagsmith is cut off inside the timeout and returns defaults", async () => {
		const service = new FeatureFlagsService(hangingClient());
		const started = Date.now();

		const { flags, degraded } = await service.evaluateFlags(identity(seed.org.id, seed.masterUser.id));
		const elapsed = Date.now() - started;

		expect(degraded).toBe(true);
		expect(flags["ui.new-dashboard"]).toBeUndefined();
		expect(elapsed).toBeLessThan(2000);
	});

	test("a hung trait lookup is included in the evaluation deadline", async () => {
		let identityCalls = 0;
		IdentityTraitTestOverrides.resolve = () => new Promise(() => {});
		const client: FlagsmithClient = {
			listFlags: async () => CATALOGUE,
			evaluateIdentity: async () => {
				identityCalls += 1;
				return {};
			},
		};
		const service = new FeatureFlagsService(client);
		const started = Date.now();
		const { degraded } = await service.evaluateFlags(identity(seed.org.id, seed.masterUser.id));
		expect(degraded).toBe(true);
		expect(identityCalls).toBe(0);
		expect(Date.now() - started).toBeLessThan(2000);
	});

	test("a failed grant lookup degrades instead of posting a developer plan", async () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		OrgFeatureGrantService.setTestOverrides({ error: new Error("db unavailable") });
		let identityCalls = 0;
		const client: FlagsmithClient = {
			listFlags: async () => CATALOGUE,
			evaluateIdentity: async () => {
				identityCalls += 1;
				return {
					mcp_server: { enabled: false, variant: null, defaulted: false },
				};
			},
		};
		const service = new FeatureFlagsService(client);
		const result = await service.evaluateFlags(identity(seed.org.id, seed.masterUser.id));
		expect(result.degraded).toBe(true);
		expect(identityCalls).toBe(0);
	});

	test("once a catalogue is known, an outage degrades every flag to its default", async () => {
		const caller = identity(seed.org.id, seed.masterUser.id);
		let calls = 0;
		const flaky: FlagsmithClient = {
			listFlags: async () => {
				calls += 1;
				if (calls === 1) {
					return CATALOGUE;
				}
				throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
			},
		};
		const service = new FeatureFlagsService(flaky);
		await service.evaluateFlags(caller);

		// Past the cache TTL the outage is visible: every flag falls back to its default.
		service.expireCatalogueForTests();
		const { flags, degraded } = await service.evaluateFlags(caller);

		expect(degraded).toBe(true);
		expect(flags["ui.new-dashboard"]).toEqual({ enabled: false, variant: null, defaulted: true });
		expect(flags["experiment.onboarding-copy"]).toEqual({ enabled: false, variant: null, defaulted: true });
	});

	test("degraded admin list shows flags disabled", async () => {
		let calls = 0;
		const flaky: FlagsmithClient = {
			listFlags: async () => {
				calls += 1;
				if (calls === 1) {
					return CATALOGUE;
				}
				throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
			},
		};
		const service = new FeatureFlagsService(flaky);
		await service.listFlagDefinitions();

		// Past the cache TTL the fetch fails: the known flags stay listed, all off.
		service.expireCatalogueForTests();
		const { flags, degraded } = await service.listFlagDefinitions();

		expect(degraded).toBe(true);
		expect(flags.map(flag => flag.key).sort()).toEqual(CATALOGUE.map(flag => flag.key).sort());
		for (const flag of flags) {
			expect(flag.enabled).toBe(false);
		}
	});

	test("the real HTTP client fails safe against an unreachable address", async () => {
		const client = new HttpFlagsmithClient(new StaticServerKeyProvider(SERVER_KEY), "http://127.0.0.1:9", 500);
		const service = new FeatureFlagsService(client);
		const started = Date.now();

		const { flags, degraded } = await service.evaluateFlags(identity(seed.org.id, seed.masterUser.id));

		expect(degraded).toBe(true);
		expect(flags).toEqual({});
		expect(Date.now() - started).toBeLessThan(2000);
	});
});

describe("GET /api/feature_flag (FLG-AC-4)", () => {
	const SENTINEL = "sentinel-remote-config-do-not-leak";
	let server: ReturnType<typeof Bun.serve> | null = null;
	let seenKey: string | null = null;
	let identifiers: string[] = [];

	function startFlagsmith() {
		seenKey = null;
		identifiers = [];
		server = Bun.serve({
			port: 0,
			async fetch(request) {
				seenKey = request.headers.get("x-environment-key");
				const url = new URL(request.url);
				const identifier = url.searchParams.get("identifier") ?? "";
				identifiers.push(identifier);
				const sessionOrg = identifier === seed.org.id;
				return Response.json({
					identifier,
					flags: [
						{
							feature: { name: "ui.new-dashboard", type: "STANDARD" },
							enabled: sessionOrg,
							feature_state_value: SENTINEL,
							variant: sessionOrg ? "session-variant" : "foreign-variant",
							multivariate_options: [{ string_value: "hidden", percentage_allocation: 100 }],
							percentage_allocation: 100,
						},
					],
					segment: { name: "hidden-segment", rules: [{ org_id: "other-tenant" }] },
					overrides: [{ org_id: "other-tenant", enabled: true }],
					multivariate_options: [],
					admin_url: "http://flagsmith.internal/admin",
					other_tenant: { org_id: "other-tenant", enabled: true },
				});
			},
		});
		return new HttpFlagsmithClient(new StaticServerKeyProvider(SERVER_KEY), `http://127.0.0.1:${server.port}`, 1500);
	}

	afterEach(() => {
		server?.stop(true);
		server = null;
	});

	test("resolved flags are the caller org", async () => {
		FeatureFlagsTestOverrides.client = startFlagsmith();
		const other = await seedOrg({ orgName: "Foreign Flags Org" });

		const first = await testRequest("/api/feature_flag", {
			token: seed.masterUser.token,
			query: { org_id: other.org.id },
			body: { org_id: other.org.id },
		});
		expect(first.status).toBe(200);
		expect(first.headers.get("cache-control")).toBe("private, no-store");
		const firstRaw = await first.text();
		const firstBody = JSON.parse(firstRaw) as {
			flags: Record<string, { enabled: boolean; variant: string | null; defaulted: boolean }>;
			degraded: boolean;
			evaluated_for: { org_id: string; user_id: string };
		};
		expect(featureFlagsResponseSchema.safeParse(firstBody).success).toBe(true);

		const secondUser = await seedUser(seed.org.id, seed.roles.viewer.id);
		setupUserOrgTuples(secondUser.id, seed.org.id, { can_view: true });
		const second = await testRequest("/api/feature_flag", { token: secondUser.token });
		expect(second.status).toBe(200);
		expect(second.headers.get("cache-control")).toBe("private, no-store");
		const secondRaw = await second.text();
		const secondBody = JSON.parse(secondRaw) as typeof firstBody;
		expect(featureFlagsResponseSchema.safeParse(secondBody).success).toBe(true);

		expect(firstBody.evaluated_for).toEqual({ org_id: seed.org.id, user_id: seed.masterUser.id });
		expect(secondBody.evaluated_for).toEqual({ org_id: seed.org.id, user_id: secondUser.id });
		expect(firstBody.flags).toEqual(secondBody.flags);
		expect(firstBody.flags["ui.new-dashboard"]).toEqual({
			enabled: true,
			variant: "session-variant",
			defaulted: false,
		});
		expect(firstBody.degraded).toBe(false);
		expect(identifiers.every(identifier => identifier === seed.org.id)).toBe(true);
		expect(identifiers).not.toContain(other.org.id);

		const raw = `${firstRaw}${secondRaw}`;
		for (const forbidden of [
			SENTINEL,
			"multivariate_options",
			"percentage_allocation",
			"feature_state_value",
			"admin_url",
			"foreign-variant",
			"hidden-segment",
			"other-tenant",
			"overrides",
			other.org.id,
			SERVER_KEY,
		]) {
			expect(raw.includes(forbidden)).toBe(false);
		}
		expect(raw.toLowerCase().includes("environment-key")).toBe(false);
		expect(raw.toLowerCase().includes("server_key")).toBe(false);
		expect(seenKey).toBe(SERVER_KEY);
	});

	test("foreign org id is not evaluated", async () => {
		FeatureFlagsTestOverrides.client = startFlagsmith();
		const other = await seedOrg({ orgName: "Unevaluated Flags Org" });

		const queried = await testRequest("/api/feature_flag", {
			token: seed.masterUser.token,
			query: { org_id: other.org.id },
		});
		expect(queried.status).toBe(200);
		const queriedBody = await queried.json<{
			flags: Record<string, { variant: string | null }>;
			evaluated_for: { org_id: string };
		}>();
		expect(queriedBody.evaluated_for.org_id).toBe(seed.org.id);
		expect(queriedBody.flags["ui.new-dashboard"]?.variant).toBe("session-variant");

		const bodied = await testRequest("/api/feature_flag", {
			token: viewerToken,
			body: { org_id: other.org.id, orgId: other.org.id },
		});
		expect(bodied.status).toBe(200);
		const bodiedBody = await bodied.json<{ evaluated_for: { org_id: string }; flags: Record<string, { variant: string | null }> }>();
		expect(bodiedBody.evaluated_for.org_id).toBe(seed.org.id);
		expect(bodiedBody.flags["ui.new-dashboard"]?.variant).toBe("session-variant");
		expect(identifiers.every(identifier => identifier === seed.org.id)).toBe(true);

		const denied = await testRequest("/api/feature_flag", {
			token: seed.masterUser.token,
			headers: { "X-EnvSync-Org-Id": other.org.id },
		});
		expect(denied.status).toBe(403);
		const deniedRaw = await denied.text();
		const deniedBody = JSON.parse(deniedRaw) as { code?: string; flags?: unknown };
		expect(deniedBody.code).toBe("AUTH_ORG_MEMBERSHIP_REQUIRED");
		expect(deniedBody.flags).toBeUndefined();
		expect(deniedRaw.includes("session-variant")).toBe(false);
		expect(deniedRaw.includes("foreign-variant")).toBe(false);
		expect(identifiers).not.toContain(other.org.id);
	});

	test("writes and the admin read return 404 for a viewer and an org admin", async () => {
		const methods = ["POST", "PUT", "PATCH", "DELETE"] as const;
		const paths = ["/api/feature_flag", "/api/feature_flag/admin"] as const;
		for (const token of [viewerToken, seed.masterUser.token]) {
			for (const path of paths) {
				for (const method of methods) {
					const res = await testRequest(path, { method, token, body: { org_id: "other" } });
					expect(res.status).toBe(404);
					const raw = await res.text();
					expect(raw.includes("\"flags\"")).toBe(false);
				}
				const adminGet = await testRequest(`${path === "/api/feature_flag" ? "/api/feature_flag/admin" : path}`, { token });
				expect(adminGet.status).toBe(404);
			}
			const missing = await testRequest("/api/feature_flag/admin", { token });
			expect(missing.status).toBe(404);
			expect((await missing.text()).includes("\"flags\"")).toBe(false);
		}

		expect((await testRequest("/api/feature_flag")).status).toBe(401);
		expect((await testRequest("/api/feature_flag/admin")).status).toBe(401);
		expect((await testRequest("/api/feature_flag", { method: "POST" })).status).toBe(401);
		expect((await testRequest("/api/feature_flag/admin", { method: "DELETE" })).status).toBe(401);
	});
});

describe("plan and entitlement gating is unchanged (FLG-AC-8)", () => {
	test("a flag cannot unlock a feature the plan does not entitle", async () => {
		const { Hono } = await import("hono");
		const { enterpriseGuard } = await import("@/middlewares/enterprise.middleware");
		const { ForbiddenError } = await import("@/libs/errors");

		const GATED_FLAG: FlagDefinition = {
			key: "oidc.sso",
			name: "SSO",
			description: "Enterprise SSO.",
			enabled: true,
			kind: "boolean",
			variants: [],
			default_variant: null,
		};
		FeatureFlagsTestOverrides.client = stubClient([GATED_FLAG]);

		EditionPolicyService.setTestOverrides({
			edition: "enterprise",
			deployment_mode: "selfhosted",
			license_enforcement: true,
		});
		// The plan entitles "management" only — not "oidc".
		EntitlementService.setTestOverrides({
			claims: {
				ver: 1,
				install_fingerprint: "test-install-fp-p4",
				edition: "enterprise",
				features: ["management"],
			},
		});

		// The flag really is on for this identity...
		const flags = await FeatureFlagsService.getInstance().evaluateFlags(
			identity(seed.org.id, seed.masterUser.id),
		);
		expect(flags.flags["oidc.sso"]).toEqual({ enabled: true, variant: null, defaulted: false });

		// ...and the entitlement gate still denies the feature.
		const app = new Hono();
		app.onError((err, c) => {
			if (err instanceof ForbiddenError) {
				return c.json({ code: err.code, error: err.message }, 403);
			}
			throw err;
		});
		app.use("/api/oidc/*", enterpriseGuard("oidc"));
		app.get("/api/oidc/x", c => c.json({ ok: true }));

		const res = await app.request("http://localhost/api/oidc/x");
		expect(res.status).toBe(403);
		// The gate denies on entitlement alone — the flag is not consulted.
		expect(await res.json()).toMatchObject({ code: "ENTITLEMENT_FEATURE_MISSING" });
	});
});

describe("the server key is sealed, not stored (FLG-AC-2)", () => {
	test("only a sealed envelope is accepted as the key reference", () => {
		expect(parseKeyEnvelope("")).toBeNull();
		expect(parseKeyEnvelope("sm2-plain-key-value")).toBeNull();
		expect(parseKeyEnvelope("enc:v1:")).toBeNull();
		expect(parseKeyEnvelope("enc:v1:org-1:scope-1:key-version-1:Y2lwaGVydGV4dA==")).toEqual({
			orgId: "org-1",
			scopeId: "scope-1",
			keyVersionId: "key-version-1",
			ciphertext: "Y2lwaGVydGV4dA==",
		});
	});

	test("flag definitions never carry key material", () => {
		const definition = toFlagDefinition({
			key: "ui.new-dashboard",
			name: "New dashboard",
			description: "Shows the redesigned dashboard.",
			enabled: true,
			multivariate_options: [
				{ string_value: "control", percentage_allocation: 50 },
				{ string_value: "variant-a", percentage_allocation: 50 },
			],
		});
		expect(definition).not.toBeNull();
		const serialized = JSON.stringify(definition);
		expect(serialized.includes("environment_key")).toBe(false);
		expect(serialized.includes("server_key")).toBe(false);
		expect(serialized.includes(SERVER_KEY)).toBe(false);
	});
});

describe("Flagsmith 2.299 identity evaluation (FLG-AC-3)", () => {
	function sdkClient(port: number | undefined) {
		if (port === undefined) throw new Error("test server did not bind");
		return new HttpFlagsmithClient(new StaticServerKeyProvider(SERVER_KEY), `http://127.0.0.1:${port}`, 1500);
	}

	test("org override wins over the global default", async () => {
		const identifiers: string[] = [];
		const posted: Array<{ identifier?: string; traits?: Array<{ trait_key?: string; trait_value?: string }> }> = [];
		const server = Bun.serve({
			port: 0,
			async fetch(request) {
				const url = new URL(request.url);
				if (request.headers.get("x-environment-key") !== SERVER_KEY) {
					return new Response("unauthorized", { status: 401 });
				}
				if (url.pathname.endsWith("/flags/")) {
					return Response.json([
						{
							feature: { name: "ui.new-dashboard", type: "STANDARD" },
							enabled: false,
							feature_state_value: "global-default-remote-config",
						},
					]);
				}
				if (!url.pathname.endsWith("/identities/")) {
					return Response.json({ detail: "unknown" }, { status: 404 });
				}
				const identifier = url.searchParams.get("identifier") ?? "";
				identifiers.push(identifier);
				if (request.method === "POST") {
					posted.push(await request.json());
				}
				const override = identifier === "org-a";
				return Response.json({
					identifier,
					flags: [
						{
							feature: { name: "ui.new-dashboard", type: "STANDARD" },
							enabled: override,
							variant: override ? "org-override" : null,
							feature_state_value: "do-not-leak-remote-config",
						},
					],
				});
			},
		});
		try {
			const service = new FeatureFlagsService(sdkClient(server.port));
			const first = await service.evaluateFlags({ orgId: "org-a", userId: "user-1" });
			const second = await service.evaluateFlags({ orgId: "org-a", userId: "user-2" });
			const orgBUser = await service.evaluateFlags({ orgId: "org-b", userId: "user-1" });
			const orgBOther = await service.evaluateFlags({ orgId: "org-b", userId: "user-9" });

			expect(first.degraded).toBe(false);
			expect(first.flags["ui.new-dashboard"]).toEqual({ enabled: true, variant: "org-override", defaulted: false });
			expect(second.flags).toEqual(first.flags);
			expect(orgBUser.flags["ui.new-dashboard"]).toEqual({ enabled: false, variant: null, defaulted: false });
			expect(orgBOther.flags).toEqual(orgBUser.flags);
			expect(identifiers.filter(identifier => identifier === "org-a")).toEqual(["org-a"]);
			expect(identifiers.filter(identifier => identifier === "org-b")).toEqual(["org-b"]);
			expect(identifiers.some(identifier => identifier.includes("user-"))).toBe(false);
			expect(posted.map(body => body.identifier).sort()).toEqual(["org-a", "org-b"]);
			for (const body of posted) {
				const traits = body.traits ?? [];
				expect(traits.find(trait => trait.trait_key === "org_id")?.trait_value).toBe(body.identifier);
				expect(traits.some(trait => trait.trait_key === "plan")).toBe(true);
				expect(JSON.stringify(body).includes(SERVER_KEY)).toBe(false);
				expect(JSON.stringify(body).includes("user-")).toBe(false);
			}
			expect(JSON.stringify({ first, orgBUser }).includes("do-not-leak-remote-config")).toBe(false);
		} finally {
			server.stop(true);
		}
	});

	test("uses the identity endpoint per org and does not return remote config", async () => {
		const identifiers: string[] = [];
		const posted: Array<{ identifier?: string; traits?: unknown }> = [];
		let hits = 0;
		const server = Bun.serve({
			port: 0,
			async fetch(request) {
				hits += 1;
				const url = new URL(request.url);
				if (request.headers.get("x-environment-key") !== SERVER_KEY) {
					return new Response("unauthorized", { status: 401 });
				}
				if (url.pathname.endsWith("/identities/")) {
					const identifier = url.searchParams.get("identifier") ?? "";
					identifiers.push(identifier);
					if (request.method === "POST") {
						posted.push(await request.json());
					}
					const orgA = identifier === "org-a";
					return Response.json({
						identifier,
						flags: [
							{
								feature: { name: "ui.new-dashboard", type: "STANDARD" },
								enabled: orgA,
								feature_state_value: "do-not-leak-remote-config",
								variant: null,
							},
							{
								feature: { name: "experiment.onboarding-copy", type: "MULTIVARIATE" },
								enabled: true,
								feature_state_value: "control-value-secret",
								variant: orgA ? "from-flagsmith" : "control",
							},
						],
					});
				}
				if (url.pathname.endsWith("/flags/")) {
					return Response.json([
						{
							feature: { name: "ui.new-dashboard", type: "STANDARD" },
							enabled: false,
							feature_state_value: "do-not-leak-remote-config",
						},
					]);
				}
				return Response.json({ detail: "unknown" }, { status: 404 });
			},
		});

		const events: Array<{ properties?: Record<string, string | number | boolean | null> }> = [];
		FeatureFlagsTestOverrides.capture = input => events.push(input);
		try {
			const client = sdkClient(server.port);
			const definitions = await client.listFlags();
			expect(definitions).toEqual([
				expect.objectContaining({ key: "ui.new-dashboard", enabled: false, kind: "boolean", variants: [] }),
			]);
			expect(JSON.stringify(definitions).includes("do-not-leak-remote-config")).toBe(false);

			const service = new FeatureFlagsService(client);
			const orgA = await service.evaluateFlags({ orgId: "org-a", userId: "user-1" });
			const orgAAgain = await service.evaluateFlags({ orgId: "org-a", userId: "user-1" });
			const orgB = await service.evaluateFlags({ orgId: "org-b", userId: "user-1" });
			await service.evaluateFlags({ orgId: "a&b=1", userId: "user-2" });

			expect(orgA.degraded).toBe(false);
			expect(orgA.flags["ui.new-dashboard"]).toEqual({ enabled: true, variant: null, defaulted: false });
			expect(orgA.flags["experiment.onboarding-copy"]).toEqual({
				enabled: true,
				variant: "from-flagsmith",
				defaulted: false,
			});
			expect(orgAAgain.flags["experiment.onboarding-copy"]?.variant).toBe("from-flagsmith");
			expect(orgB.flags["ui.new-dashboard"]).toEqual({ enabled: false, variant: null, defaulted: false });
			expect(orgB.flags["experiment.onboarding-copy"]?.variant).toBe("control");
			expect(identifiers).toContain("org-a");
			expect(identifiers).toContain("org-b");
			expect(identifiers).toContain("a&b=1");
			expect(identifiers.some(identifier => identifier.includes("user-"))).toBe(false);
			// The second org-a read is served from the org cache.
			expect(identifiers.filter(identifier => identifier === "org-a").length).toBe(1);
			expect(posted.every(body => {
				const traits = body.traits as Array<{ trait_key?: string; trait_value?: string }> | undefined;
				const orgId = traits?.find(trait => trait.trait_key === "org_id");
				const plan = traits?.find(trait => trait.trait_key === "plan");
				return orgId?.trait_value === body.identifier && typeof plan?.trait_value === "string";
			})).toBe(true);

			const serialized = JSON.stringify({ orgA, orgB, events });
			expect(serialized.includes("do-not-leak-remote-config")).toBe(false);
			expect(serialized.includes("control-value-secret")).toBe(false);
			expect(serialized.toLowerCase().includes("email")).toBe(false);
			expect(serialized.includes(SERVER_KEY)).toBe(false);
			const variants = events.map(event => event.properties?.variant);
			expect(variants.filter(variant => variant === "from-flagsmith").length).toBe(1);
			expect(variants.filter(variant => variant === "control").length).toBe(2);
			expect(hits).toBeGreaterThan(0);
		} finally {
			server.stop(true);
		}
	});

	test("a redirect does not forward the server key and evaluation fails closed", async () => {
		let hops = 0;
		const upstream = Bun.serve({
			port: 0,
			fetch(request) {
				hops += 1;
				if (request.headers.get("x-environment-key")) hops += 10;
				return Response.json([]);
			},
		});
		const redirector = Bun.serve({
			port: 0,
			fetch() {
				return new Response(null, {
					status: 302,
					headers: { Location: `http://127.0.0.1:${upstream.port}/api/v1/flags/` },
				});
			},
		});
		try {
			const client = sdkClient(redirector.port);
			const service = new FeatureFlagsService(client);
			const result = await service.evaluateFlags(identity("org-redirect", "user-redirect"));
			expect(result.degraded).toBe(true);
			expect(result.flags).toEqual({});
			expect(hops).toBe(0);
		} finally {
			redirector.stop(true);
			upstream.stop(true);
		}
	});

	test("a credentialed or non-http Flagsmith URL fails closed before any request", async () => {
		let hits = 0;
		const server = Bun.serve({
			port: 0,
			fetch() {
				hits += 1;
				return Response.json([]);
			},
		});
		try {
			const credentialed = new HttpFlagsmithClient(
				new StaticServerKeyProvider(SERVER_KEY),
				`http://user:pw@127.0.0.1:${server.port}`,
				500,
			);
			const blocked = await new FeatureFlagsService(credentialed).evaluateFlags(identity("org", "user"));
			expect(blocked.degraded).toBe(true);
			expect(hits).toBe(0);

			const fileUrl = new HttpFlagsmithClient(new StaticServerKeyProvider(SERVER_KEY), "file:///etc/passwd", 500);
			const fileResult = await new FeatureFlagsService(fileUrl).evaluateFlags(identity("org", "user"));
			expect(fileResult.degraded).toBe(true);
			expect(hits).toBe(0);
		} finally {
			server.stop(true);
		}
	});

	test("an unexpected payload fails closed instead of an empty healthy catalogue", async () => {
		const server = Bun.serve({
			port: 0,
			fetch() {
				return Response.json({ detail: "not-a-catalogue" });
			},
		});
		try {
			const service = new FeatureFlagsService(sdkClient(server.port));
			const result = await service.evaluateFlags(identity("org-unexpected", "user-unexpected"));
			expect(result.degraded).toBe(true);
			expect(result.flags).toEqual({});
		} finally {
			server.stop(true);
		}
	});

	test("an unusable server key is refused without echoing it", async () => {
		const client = new HttpFlagsmithClient(new StaticServerKeyProvider("k".repeat(600)), "http://127.0.0.1:9", 200);
		let message = "";
		try {
			await client.listFlags();
		} catch (error) {
			message = error instanceof Error ? error.message : String(error);
		}
		expect(message).toBe("The Flagsmith server key is not usable.");
	});

	test("a blank or control-character identity fails closed without calling Flagsmith", async () => {
		let calls = 0;
		const client: FlagsmithClient = {
			listFlags: async () => {
				calls += 1;
				return CATALOGUE;
			},
			evaluateIdentity: async () => {
				calls += 1;
				return {};
			},
		};
		const service = new FeatureFlagsService(client);
		const blank = await service.evaluateFlags({ orgId: "", userId: "user" });
		const control = await service.evaluateFlags({ orgId: "org\nid", userId: "user" });
		const huge = await service.evaluateFlags({ orgId: "o".repeat(600), userId: "user" });
		expect(blank).toEqual({ flags: {}, degraded: true });
		expect(control.degraded).toBe(true);
		expect(huge.degraded).toBe(true);
		expect(calls).toBe(0);
	});

	test("an identity outage defaults previously seen flags off", async () => {
		let calls = 0;
		const client: FlagsmithClient = {
			listFlags: async () => {
				throw new FlagCatalogueUnavailableError("catalogue must not decide evaluation");
			},
			evaluateIdentity: async () => {
				calls += 1;
				if (calls === 1) {
					const flags: Record<string, FlagEvaluation> = {
						"ui.new-dashboard": { enabled: true, variant: null, defaulted: false },
					};
					return flags;
				}
				throw new FlagCatalogueUnavailableError("Flagsmith is unreachable.");
			},
		};
		const service = new FeatureFlagsService(client);
		const caller = identity("org-outage", "user-outage");
		const first = await service.evaluateFlags(caller);
		expect(first.flags["ui.new-dashboard"]?.enabled).toBe(true);
		service.expireCatalogueForTests();
		const second = await service.evaluateFlags(caller);
		expect(second.degraded).toBe(true);
		expect(second.flags["ui.new-dashboard"]).toEqual({ enabled: false, variant: null, defaulted: true });
	});

	test("the legacy weighted catalogue still buckets locally", () => {
		expect(parseIdentityEvaluations({
			flags: [{ key: "ui.new-dashboard", enabled: true, multivariate_options: [] }],
		})).toBeNull();
		expect(parseIdentityEvaluations({})).toEqual({});
		const definition = toFlagDefinition({
			feature: { name: "experiment.onboarding-copy", type: "MULTIVARIATE" },
			enabled: true,
			feature_state_value: "control-value-secret",
		});
		expect(definition?.kind).toBe("multivariate");
		expect(definition?.key).toBe("experiment.onboarding-copy");
		expect(JSON.stringify(definition).includes("control-value-secret")).toBe(false);
	});

	test("the admin link is an http(s) URL with no userinfo", () => {
		expect(safeFlagsmithAdminUrl("")).toBe("");
		expect(safeFlagsmithAdminUrl("http://flagsmith:8000/admin/")).toBe("http://flagsmith:8000/admin/");
		expect(safeFlagsmithAdminUrl("javascript:alert(1)")).toBe("");
		expect(safeFlagsmithAdminUrl("http://user:pw@flagsmith:8000/admin/")).toBe("");
		expect(safeFlagsmithAdminUrl("not a url")).toBe("");
	});
});
