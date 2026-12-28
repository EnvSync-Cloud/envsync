import { afterEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";
import { EntitlementService } from "@/services/entitlement.service";
import { FeatureFlagsService, FeatureFlagsTestOverrides } from "@/services/feature-flags.service";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { OrgService } from "@/services/org.service";
import { limitsForPlan } from "@/services/plan.catalog";
import { seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

function setLiveAgenticVault(enabled: boolean, defaulted = false) {
	FeatureFlagsTestOverrides.client = {
		listFlags: async () => [],
		evaluateIdentity: async () => ({
			agentic_vault: { enabled, variant: null, defaulted },
		}),
	};
	FeatureFlagsService.resetForTests();
}

describe("token vault settings agentic_vault gate", () => {
	const previousTokenVault = process.env.TOKEN_VAULT;

	afterEach(() => {
		FeatureFlagsService.resetForTests();
		FeatureFlagsTestOverrides.client = null;
		OrgFeatureGrantService.clearTestOverrides();
		EntitlementService.clearTestOverrides();
		EntitlementService.clearCache();
		EditionPolicyService.clearTestOverrides();
		if (previousTokenVault === undefined) delete process.env.TOKEN_VAULT;
		else process.env.TOKEN_VAULT = previousTokenVault;
	});

	test("live explicit off closes settings read and enable", async () => {
		setLiveAgenticVault(false);
		const seed = await seedOrg({ orgName: "Token vault settings flag off" });

		const read = await testRequest("/api/token_vault/settings", { token: seed.masterUser.token });
		expect(read.status).toBe(403);
		expect(JSON.parse(await read.text()).code).toBe("FEATURE_FLAG_DISABLED");

		const write = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(write.status).toBe(403);
		expect(JSON.parse(await write.text()).code).toBe("FEATURE_FLAG_DISABLED");

		const loosen = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { auto_approve_non_protected: true },
		});
		expect(loosen.status).toBe(403);
		expect(JSON.parse(await loosen.text()).code).toBe("FEATURE_FLAG_DISABLED");
	});

	test("live explicit off still lets an admin disable or tighten persisted settings", async () => {
		process.env.TOKEN_VAULT = "on";
		setLiveAgenticVault(false);
		const seed = await seedOrg({ orgName: "Token vault settings disable while flag off" });
		await OrgService.updateOrg(seed.org.id, {
			metadata: {
				token_vault_enabled: true,
				token_vault_auto_approve_non_protected: true,
			},
		});

		const disable = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { enabled: false },
		});
		expect(disable.status).toBe(200);
		const disabledBody = await disable.json<{
			org_enabled: boolean;
			enabled: boolean;
			auto_approve_non_protected: boolean;
		}>();
		expect(disabledBody.org_enabled).toBe(false);
		expect(disabledBody.enabled).toBe(false);
		expect(disabledBody.auto_approve_non_protected).toBe(true);

		await OrgService.updateOrg(seed.org.id, {
			metadata: {
				token_vault_enabled: true,
				token_vault_auto_approve_non_protected: true,
			},
		});

		const tighten = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { auto_approve_non_protected: false },
		});
		expect(tighten.status).toBe(200);
		const tightenedBody = await tighten.json<{
			org_enabled: boolean;
			auto_approve_non_protected: boolean;
		}>();
		expect(tightenedBody.org_enabled).toBe(true);
		expect(tightenedBody.auto_approve_non_protected).toBe(false);

		const mixedLoosen = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { enabled: false, auto_approve_non_protected: true },
		});
		expect(mixedLoosen.status).toBe(403);
		expect(JSON.parse(await mixedLoosen.text()).code).toBe("FEATURE_FLAG_DISABLED");
	});

	test("an org without agentic_vault cannot read or toggle settings", async () => {
		EditionPolicyService.setTestOverrides({
			edition: "enterprise",
			deployment_mode: "hosted",
		});
		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: "org-no-vault",
				plan: "plus",
				features: ["oidc"],
				limits: limitsForPlan("plus"),
				overlay_features: [],
				source: "billing",
				updated_by: null,
				created_at: new Date().toISOString(),
				updated_at: new Date().toISOString(),
			},
		});
		const seed = await seedOrg({ orgName: "Token vault settings not entitled" });

		const read = await testRequest("/api/token_vault/settings", { token: seed.masterUser.token });
		expect(read.status).toBe(403);
		expect(JSON.parse(await read.text()).code).toBe("FEATURE_FLAG_DISABLED");

		const write = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { enabled: true },
		});
		expect(write.status).toBe(403);
		expect(JSON.parse(await write.text()).code).toBe("FEATURE_FLAG_DISABLED");

		process.env.TOKEN_VAULT = "on";
		await OrgService.updateOrg(seed.org.id, {
			metadata: { token_vault_enabled: true, token_vault_auto_approve_non_protected: true },
		});
		const disable = await testRequest("/api/token_vault/settings", {
			method: "PUT",
			token: seed.masterUser.token,
			body: { enabled: false },
		});
		expect(disable.status).toBe(200);
		expect((await disable.json<{ org_enabled: boolean }>()).org_enabled).toBe(false);
	});
});
