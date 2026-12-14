import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import {
	FlagCatalogueUnavailableError,
	HttpFlagsmithClient,
	StaticServerKeyProvider,
	parseKeyEnvelope,
	toFlagDefinition,
	type FlagDefinition,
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

/** Finds an identity that lands on `variant`, so every variant is covered deterministically. */
function identityForVariant(variant: string): FlagIdentity {
	const orgId = "org-variant-coverage";
	for (let index = 0; index < 10_000; index++) {
		const candidate = identity(orgId, `user-${index}`);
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

	test("evaluation is scoped to the org and user identity", async () => {
		const service = new FeatureFlagsService(stubClient(CATALOGUE));
		const first = identity(seed.org.id, "user-a");
		const second = identity(seed.org.id, "user-b");

		const firstResult = await service.evaluateFlag(MULTIVARIATE.key, first);
		const secondResult = await service.evaluateFlag(MULTIVARIATE.key, second);
		const firstAgain = await service.evaluateFlag(MULTIVARIATE.key, first);

		expect(firstResult.variant).toBe(pickVariant(MULTIVARIATE, identityIdFor(first)));
		expect(secondResult.variant).toBe(pickVariant(MULTIVARIATE, identityIdFor(second)));
		expect(firstAgain.variant).toBe(firstResult.variant);
	});

	test("the same user always gets the same variant, and 1000 identities split within tolerance (FLG-AC-6)", async () => {
		const service = new FeatureFlagsService(stubClient([MULTIVARIATE]));
		const counts: Record<string, number> = {};

		for (let index = 0; index < 1000; index++) {
			const caller = identity(seed.org.id, `synthetic-${index}`);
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
	let server: ReturnType<typeof Bun.serve> | null = null;
	let seenKey: string | null = null;

	function startFlagsmith(flags: FlagDefinition[]) {
		seenKey = null;
		server = Bun.serve({
			port: 0,
			fetch(request) {
				seenKey = request.headers.get("x-environment-key");
				return Response.json({
					flags: flags.map(flag => ({
						key: flag.key,
						name: flag.name,
						description: flag.description,
						enabled: flag.enabled,
						default_variation: flag.default_variant,
						multivariate_options: flag.variants.map(variant => ({
							string_value: variant.name,
							percentage_allocation: variant.weight,
						})),
					})),
				});
			},
		});
		return new HttpFlagsmithClient(new StaticServerKeyProvider(SERVER_KEY), `http://127.0.0.1:${server.port}`, 1500);
	}

	afterEach(() => {
		server?.stop(true);
		server = null;
	});

	test("each user sees only their own evaluation and the response carries no key", async () => {
		FeatureFlagsTestOverrides.client = startFlagsmith(CATALOGUE);

		const first = await testRequest("/api/feature_flag", { token: seed.masterUser.token });
		expect(first.status).toBe(200);
		const firstRaw = await first.text();
		const firstBody = JSON.parse(firstRaw) as {
			flags: Record<string, { enabled: boolean; variant: string | null; defaulted: boolean }>;
			degraded: boolean;
			evaluated_for: { org_id: string; user_id: string };
		};

		const secondUser = await seedUser(seed.org.id, seed.roles.viewer.id);
		setupUserOrgTuples(secondUser.id, seed.org.id, { can_view: true });
		const second = await testRequest("/api/feature_flag", { token: secondUser.token });
		expect(second.status).toBe(200);
		const secondRaw = await second.text();
		const secondBody = JSON.parse(secondRaw) as typeof firstBody;

		// Identity scoping: each response is computed for the caller only.
		expect(firstBody.evaluated_for).toEqual({ org_id: seed.org.id, user_id: seed.masterUser.id });
		expect(secondBody.evaluated_for).toEqual({ org_id: seed.org.id, user_id: secondUser.id });
		expect(firstBody.flags["experiment.onboarding-copy"].variant).toBe(
			pickVariant(MULTIVARIATE, identityIdFor(identity(seed.org.id, seed.masterUser.id))),
		);
		expect(secondBody.flags["experiment.onboarding-copy"].variant).toBe(
			pickVariant(MULTIVARIATE, identityIdFor(identity(seed.org.id, secondUser.id))),
		);
		expect(firstBody.flags["ui.new-dashboard"]).toEqual({ enabled: true, variant: null, defaulted: false });
		expect(firstBody.degraded).toBe(false);

		// The server key travels only in the request header to Flagsmith.
		expect(seenKey).toBe(SERVER_KEY);
		const raw = `${firstRaw}${secondRaw}`;
		expect(raw.includes(SERVER_KEY)).toBe(false);
		expect(raw.toLowerCase().includes("environment-key")).toBe(false);
		expect(raw.toLowerCase().includes("server_key")).toBe(false);
	});

	test("the admin listing is read-only and exposes no key", async () => {
		FeatureFlagsTestOverrides.client = startFlagsmith(CATALOGUE);

		const res = await testRequest("/api/feature_flag/admin", { token: seed.masterUser.token });
		expect(res.status).toBe(200);

		const raw = await res.text();
		const body = JSON.parse(raw) as {
			flags: Array<{ key: string; kind: string; variants: string[]; default_variant: string | null }>;
			admin_url: string;
			read_only: boolean;
			degraded: boolean;
		};

		expect(body.read_only).toBe(true);
		expect(body.flags.map(flag => flag.key).sort()).toEqual(CATALOGUE.map(flag => flag.key).sort());
		const multivariate = body.flags.find(flag => flag.key === MULTIVARIATE.key);
		expect(multivariate?.kind).toBe("multivariate");
		expect(multivariate?.variants).toEqual(["control", "variant-a", "variant-b"]);
		expect(multivariate?.default_variant).toBe("control");

		expect(raw.includes(SERVER_KEY)).toBe(false);
	});

	test("a non-admin gets 403 on the admin listing", async () => {
		FeatureFlagsTestOverrides.client = stubClient(CATALOGUE);
		const res = await testRequest("/api/feature_flag/admin", { token: viewerToken });
		expect(res.status).toBe(403);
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
