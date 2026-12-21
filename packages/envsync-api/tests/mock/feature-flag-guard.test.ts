import { afterEach, describe, expect, test } from "bun:test";

import { flagGuard } from "@/middlewares/flag.middleware";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { EntitlementService } from "@/services/entitlement.service";
import { liveFeatureFlagBlocks } from "@/services/feature-flag-guard";
import { FeatureFlagsService, FeatureFlagsTestOverrides } from "@/services/feature-flags.service";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";
import { limitsForPlan } from "@/services/plan.catalog";

describe("liveFeatureFlagBlocks", () => {
	test("live explicit off is a kill-switch", () => {
		expect(liveFeatureFlagBlocks({ enabled: false, variant: null, defaulted: false, degraded: false })).toBe(true);
	});

	test("degraded or defaulted Flagsmith does not block (local/dev fallback)", () => {
		expect(liveFeatureFlagBlocks({ enabled: false, variant: null, defaulted: true, degraded: true })).toBe(false);
		expect(liveFeatureFlagBlocks({ enabled: false, variant: null, defaulted: true, degraded: false })).toBe(false);
		expect(liveFeatureFlagBlocks({ enabled: true, variant: null, defaulted: false, degraded: false })).toBe(false);
	});
});

describe("flagGuard Flagsmith kill-switch", () => {
	afterEach(() => {
		FeatureFlagsService.resetForTests();
		FeatureFlagsTestOverrides.client = null;
		OrgFeatureGrantService.clearTestOverrides();
		EntitlementService.clearTestOverrides();
		EntitlementService.clearCache();
		EditionPolicyService.clearTestOverrides();
	});

	async function requestMcp(flagEnabled: boolean, defaulted: boolean) {
		FeatureFlagsTestOverrides.client = {
			listFlags: async () => [],
			evaluateIdentity: async () => ({
				mcp_server: { enabled: flagEnabled, variant: null, defaulted },
			}),
		};
		EditionPolicyService.setTestOverrides({
			edition: "enterprise",
			deployment_mode: "hosted",
		});
		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: "org-plus",
				plan: "plus",
				features: ["mcp_server"],
				limits: limitsForPlan("plus"),
				overlay_features: [],
				source: "billing",
				updated_by: null,
				created_at: new Date().toISOString(),
				updated_at: new Date().toISOString(),
			},
		});

		const { Hono } = await import("hono");
		const { AppError, ForbiddenError } = await import("@/libs/errors");
		const app = new Hono<{ Variables: { org_id: string; user_id: string } }>();
		app.onError((err, c) => {
			if (err instanceof AppError || err instanceof ForbiddenError) {
				return c.json({ code: err.code, error: err.message }, err.statusCode as 403);
			}
			throw err;
		});
		app.use("/mcp", async (c, next) => {
			c.set("org_id", "org-plus");
			c.set("user_id", "user-1");
			await next();
		});
		app.use("/mcp", flagGuard("mcp_server"));
		app.get("/mcp", c => c.json({ ok: true }));
		return app.request("http://localhost/mcp");
	}

	test("live explicit off closes an entitled route", async () => {
		const res = await requestMcp(false, false);
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: "FEATURE_FLAG_DISABLED" });
	});

	test("defaulted Flagsmith leaves the entitlement gate in charge", async () => {
		const res = await requestMcp(false, true);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
	});
});
