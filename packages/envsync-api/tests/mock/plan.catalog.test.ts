import { describe, expect, test } from "bun:test";

import { CONTROL_FLAGS, isControlFlag } from "@/services/entitlement.types";
import { applyOverlay, eeFeaturesForPlan, isPlanId, limitsForPlan } from "@/services/plan.catalog";

describe("plan catalog", () => {
	test("parses plan ids", () => {
		expect(isPlanId("developer")).toBe(true);
		expect(isPlanId("plus")).toBe(true);
		expect(isPlanId("enterprise")).toBe(true);
		expect(isPlanId("pro")).toBe(false);
	});

	test("Developer caps projects and members and hides CR/PiT", () => {
		const limits = limitsForPlan("developer");
		expect(limits.max_projects).toBe(5);
		expect(limits.max_members).toBe(3);
		expect(limits.change_requests).toBe(false);
		expect(limits.point_in_time).toBe(false);
		expect(eeFeaturesForPlan("developer")).toEqual([]);
	});

	test("Plus+ is 3 orgs on Hosted and 1 on OSS self-host", () => {
		expect(limitsForPlan("plus", "hosted").max_orgs).toBe(3);
		expect(limitsForPlan("plus", "oss_selfhost").max_orgs).toBe(1);
		expect(limitsForPlan("plus").change_requests).toBe(true);
		expect(eeFeaturesForPlan("plus")).toEqual(expect.arrayContaining(["saml", "oidc", "rotation", "integrations"]));
		expect(eeFeaturesForPlan("plus")).not.toContain("kms");
	});

	test("Enterprise is uncapped", () => {
		const limits = limitsForPlan("enterprise");
		expect(limits.max_orgs).toBeNull();
		expect(limits.max_projects).toBeNull();
		expect(limits.certificates).toBe(true);
		expect(eeFeaturesForPlan("enterprise")).toContain("kms");
	});

	test("control flags including agent_chat stay off every plan", () => {
		expect(CONTROL_FLAGS).toContain("agent_chat");
		expect(isControlFlag("agent_chat")).toBe(true);
		for (const plan of ["developer", "plus", "enterprise"] as const) {
			for (const flag of CONTROL_FLAGS) {
				expect(eeFeaturesForPlan(plan)).not.toContain(flag);
			}
		}
	});

	test("overlay flips plan booleans and unions EE flags without raising caps", () => {
		const applied = applyOverlay(limitsForPlan("developer"), [], ["change_requests", "saml", "unknown"]);
		expect(applied.limits.change_requests).toBe(true);
		expect(applied.limits.sso).toBe(true);
		expect(applied.limits.max_projects).toBe(5);
		expect(applied.limits.max_members).toBe(3);
		expect(applied.features).toEqual(["saml"]);
	});
});
