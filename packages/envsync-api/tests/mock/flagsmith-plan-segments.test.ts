import { afterEach, describe, expect, test } from "bun:test";

import { EditionPolicyService } from "@/services/edition-policy.service";

import {
	FLAGSMITH_PLAN_SEGMENTS,
	FLAGSMITH_PLAN_TRAIT_KEY,
	desiredDocumentForTenant,
	entitlementDocumentsEqual,
	featureKeysForPlanTemplate,
	identityTraitsMatchDesired,
	planIdForSegmentName,
	planSegmentByPlan,
	planSegmentRules,
	preserveStoredCapOverrides,
	segmentDefinitionMatches,
	segmentRulesEqual,
	templateDocumentForPlan,
} from "@/services/flagsmith-plan-segments";
import type { EntitlementDocument } from "@/services/hosted-entitlement";
import { eeFeaturesForPlan, limitsForPlan } from "@/services/plan.catalog";

describe("Flagsmith plan segments", () => {
	afterEach(() => {
		EditionPolicyService.clearTestOverrides();
	});

	test("covers Developer, Pro (plus), and Enterprise", () => {
		expect(FLAGSMITH_PLAN_SEGMENTS.map(segment => segment.name)).toEqual([
			"Developer Plan",
			"Pro Plan",
			"Enterprise Plan",
		]);
		expect(planSegmentByPlan("plus").name).toBe("Pro Plan");
		expect(planIdForSegmentName("Pro Plan")).toBe("plus");
		expect(planIdForSegmentName("Plus Plan")).toBe("plus");
		expect(planIdForSegmentName("Developer Plan")).toBe("developer");
		expect(planIdForSegmentName("Enterprise Plan")).toBe("enterprise");
	});

	test("segment rules match the plan trait", () => {
		const rules = planSegmentRules("plus");
		expect(rules[0]?.rules[0]?.conditions).toEqual([
			{ operator: "EQUAL", property: FLAGSMITH_PLAN_TRAIT_KEY, value: "plus" },
		]);
	});

	test("rule comparison ignores server-assigned ids", () => {
		const desired = planSegmentRules("plus");
		const stored = [
			{
				id: 11,
				type: "ALL",
				rules: [
					{
						id: 12,
						type: "ANY",
						rules: [],
						conditions: [
							{
								id: 13,
								operator: "EQUAL",
								property: FLAGSMITH_PLAN_TRAIT_KEY,
								value: "plus",
							},
						],
					},
				],
				conditions: [],
			},
		];
		expect(segmentRulesEqual(stored, desired)).toBe(true);
		expect(segmentDefinitionMatches({ description: "Organisations whose plan trait is plus (Pro).", rules: stored }, {
			description: "Organisations whose plan trait is plus (Pro).",
			rules: desired,
		})).toBe(true);
	});

	test("rule comparison treats a NOT_EQUAL operator as different", () => {
		const desired = planSegmentRules("plus");
		const stored = [
			{
				type: "ALL",
				rules: [
					{
						type: "ANY",
						rules: [],
						conditions: [
							{
								operator: "NOT_EQUAL",
								property: FLAGSMITH_PLAN_TRAIT_KEY,
								value: "plus",
							},
						],
					},
				],
				conditions: [],
			},
		];
		expect(segmentRulesEqual(stored, desired)).toBe(false);
	});

	test("templates follow the plan catalog", () => {
		const developer = templateDocumentForPlan("developer");
		expect(developer.flags.plan).toEqual({ enabled: true, value: "developer" });
		expect(developer.flags.oidc?.enabled).toBe(false);
		expect(developer.flags.change_requests?.enabled).toBe(false);

		const pro = templateDocumentForPlan("plus");
		expect(pro.flags.plan).toEqual({ enabled: true, value: "plus" });
		for (const feature of eeFeaturesForPlan("plus")) {
			expect(pro.flags[feature]?.enabled).toBe(true);
		}
		expect(pro.flags.kms?.enabled).toBe(false);

		const enterprise = templateDocumentForPlan("enterprise");
		expect(enterprise.flags.kms?.enabled).toBe(true);
		expect(enterprise.flags.certificates?.enabled).toBe(true);
		expect(featureKeysForPlanTemplate("enterprise")).toContain("plan");
		expect(featureKeysForPlanTemplate("enterprise")).toContain("agent_chat");
		expect(developer.flags.agent_chat?.enabled).toBe(false);
		expect(pro.flags.agent_chat?.enabled).toBe(false);
		expect(enterprise.flags.agent_chat?.enabled).toBe(false);
	});

	test("tenant overlay is additive on the stored plan", () => {
		const document = desiredDocumentForTenant({
			plan: "developer",
			overlay_features: ["saml"],
		});
		expect(document.flags.plan?.value).toBe("developer");
		expect(document.flags.saml?.enabled).toBe(true);
		expect(document.flags.kms?.enabled).toBe(false);
	});

	test("an empty stored feature list keeps the plan catalog", () => {
		const document = desiredDocumentForTenant({
			plan: "plus",
			features: [],
		});
		expect(document.flags.plan?.value).toBe("plus");
		for (const feature of eeFeaturesForPlan("plus")) {
			expect(document.flags[feature]?.enabled).toBe(true);
		}
	});

	test("document and trait comparison", () => {
		const left = templateDocumentForPlan("plus");
		const right = templateDocumentForPlan("plus");
		expect(entitlementDocumentsEqual(left, right)).toBe(true);
		right.flags.oidc = { enabled: false, value: null };
		expect(entitlementDocumentsEqual(left, right)).toBe(false);
		expect(
			identityTraitsMatchDesired(
				{ org_id: "o1", plan: "plus", extra: "keep" },
				{ org_id: "o1", plan: "plus" },
			),
		).toBe(true);
		expect(identityTraitsMatchDesired({ org_id: "o1", plan: "developer" }, { org_id: "o1", plan: "plus" })).toBe(
			false,
		);
	});

	test("self-host templates use the OSS channel cap for max_orgs", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "selfhosted" });
		const document = templateDocumentForPlan("plus");
		expect(document.flags.max_orgs?.value).toBe(String(limitsForPlan("plus", "oss_selfhost").max_orgs));
		expect(document.flags.max_orgs?.value).toBe("1");
		expect(desiredDocumentForTenant({ plan: "plus" }).flags.max_orgs?.value).toBe("1");
	});

	test("hosted templates keep the hosted Plus org cap", () => {
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		expect(templateDocumentForPlan("plus").flags.max_orgs?.value).toBe("3");
		expect(desiredDocumentForTenant({ plan: "plus" }).flags.max_orgs?.value).toBe("3");
	});

	test("preserveStoredCapOverrides copies a stored max_members cap", () => {
		const catalog = templateDocumentForPlan("plus");
		expect(catalog.flags.max_members?.value).toBe("30");
		const stored: EntitlementDocument = {
			flags: {
				...catalog.flags,
				max_members: { enabled: false, value: "100" },
			},
		};
		const preserved = preserveStoredCapOverrides(catalog, stored);
		expect(preserved.flags.max_members).toEqual({ enabled: false, value: "100" });
		expect(preserveStoredCapOverrides(catalog, null)).toBe(catalog);
		expect(preserveStoredCapOverrides(catalog, catalog).flags.max_members?.value).toBe("30");
	});

	test("preserveStoredCapOverrides compares caps against the current plan template", () => {
		const developer = templateDocumentForPlan("developer");
		const plus = templateDocumentForPlan("plus");
		expect(developer.flags.max_members?.value).toBe("3");
		expect(plus.flags.max_members?.value).toBe("30");
		expect(preserveStoredCapOverrides(plus, developer).flags.max_members?.value).toBe("30");

		const overridden: EntitlementDocument = {
			flags: {
				...developer.flags,
				max_members: { enabled: false, value: "100" },
			},
		};
		expect(preserveStoredCapOverrides(plus, overridden).flags.max_members).toEqual({
			enabled: false,
			value: "100",
		});
	});
});
