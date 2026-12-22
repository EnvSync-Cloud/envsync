import { afterEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";
import {
	IdentityTraitTestOverrides,
	resolveIdentityTraits,
	traitsToRecord,
} from "@/services/flagsmith-identity-traits";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { limitsForPlan } from "@/services/plan.catalog";

afterEach(() => {
	IdentityTraitTestOverrides.resolve = null;
	OrgFeatureGrantService.clearTestOverrides();
	EditionPolicyService.clearTestOverrides();
});

describe("resolveIdentityTraits", () => {
	test("honours the test override", async () => {
		IdentityTraitTestOverrides.resolve = async orgId => [
			{ trait_key: "org_id", trait_value: orgId },
			{ trait_key: "plan", trait_value: "enterprise" },
		];
		const traits = await resolveIdentityTraits("org-x");
		expect(traitsToRecord(traits)).toEqual({ org_id: "org-x", plan: "enterprise" });
	});

	test("hosted missing grant is the developer plan", async () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		OrgFeatureGrantService.setTestOverrides({ grant: null });
		const traits = traitsToRecord(await resolveIdentityTraits("org-missing"));
		expect(traits.org_id).toBe("org-missing");
		expect(traits.plan).toBe("developer");
	});

	test("hosted synthetic org ids still evaluate as developer", async () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		const traits = traitsToRecord(await resolveIdentityTraits("org-a"));
		expect(traits.plan).toBe("developer");
		expect(traits.org_id).toBe("org-a");
	});

	test("hosted grant plan is posted on the identity", async () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: "org-plus",
				plan: "plus",
				features: ["oidc", "saml"],
				limits: limitsForPlan("plus"),
				overlay_features: [],
				source: "billing",
				updated_by: null,
				created_at: new Date().toISOString(),
				updated_at: new Date().toISOString(),
			},
		});
		const traits = traitsToRecord(await resolveIdentityTraits("org-plus"));
		expect(traits.plan).toBe("plus");
		expect(traits.org_id).toBe("org-plus");
	});

	test("a failed grant lookup does not fall back to developer", async () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		OrgFeatureGrantService.setTestOverrides({ error: new Error("db unavailable") });
		await expect(resolveIdentityTraits("org-plus")).rejects.toThrow("db unavailable");
	});
});
