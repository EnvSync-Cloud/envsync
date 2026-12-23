import { afterEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";
import { EntitlementService } from "@/services/entitlement.service";
import { FeatureFlagsService, FeatureFlagsTestOverrides } from "@/services/feature-flags.service";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { limitsForPlan } from "@/services/plan.catalog";
import { seedOrg } from "../helpers/db";
import { testRequest } from "../helpers/request";

describe("token vault settings agentic_vault gate", () => {
	afterEach(() => {
		FeatureFlagsService.resetForTests();
		FeatureFlagsTestOverrides.client = null;
		OrgFeatureGrantService.clearTestOverrides();
		EntitlementService.clearTestOverrides();
		EntitlementService.clearCache();
		EditionPolicyService.clearTestOverrides();
	});

	test("live explicit off closes settings read and update", async () => {
		FeatureFlagsTestOverrides.client = {
			listFlags: async () => [],
			evaluateIdentity: async () => ({
				agentic_vault: { enabled: false, variant: null, defaulted: false },
			}),
		};
		FeatureFlagsService.resetForTests();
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
	});
});
