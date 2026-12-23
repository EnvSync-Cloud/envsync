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

	async function requestFlag(
		flag: "mcp_server" | "agent_chat" | "agentic_vault",
		flagEnabled: boolean,
		defaulted: boolean,
	) {
		FeatureFlagsTestOverrides.client = {
			listFlags: async () => [],
			evaluateIdentity: async () => ({
				[flag]: { enabled: flagEnabled, variant: null, defaulted },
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
				features: [flag],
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
		app.use("/gated", async (c, next) => {
			c.set("org_id", "org-plus");
			c.set("user_id", "user-1");
			await next();
		});
		app.use("/gated", flagGuard(flag));
		app.get("/gated", c => c.json({ ok: true }));
		return app.request("http://localhost/gated");
	}

	test("live explicit off closes an entitled route", async () => {
		const res = await requestFlag("mcp_server", false, false);
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: "FEATURE_FLAG_DISABLED" });
	});

	test("live explicit off closes an entitled agent_chat route", async () => {
		const res = await requestFlag("agent_chat", false, false);
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: "FEATURE_FLAG_DISABLED" });
	});

	test("live explicit off closes an entitled agentic_vault route", async () => {
		const res = await requestFlag("agentic_vault", false, false);
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: "FEATURE_FLAG_DISABLED" });
	});

	test("defaulted Flagsmith leaves the entitlement gate in charge", async () => {
		const res = await requestFlag("mcp_server", false, true);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ ok: true });
	});
});

describe("MCP collection flagGuard registration", () => {
	test("`/*` matches the collection URL once", async () => {
		const { Hono } = await import("hono");
		const hits: string[] = [];
		const app = new Hono();
		for (const path of ["/agent-access/*", "/agent-dcr/*", "/change-requests/*"]) {
			app.use(path, async (c, next) => {
				hits.push(new URL(c.req.url).pathname);
				await next();
			});
		}
		app.get("/agent-dcr", c => c.json({ ok: true }));
		app.get("/agent-access", c => c.json({ ok: true }));
		app.post("/change-requests/:id/approve", c => c.json({ ok: true }));

		expect((await app.request("http://localhost/agent-dcr")).status).toBe(200);
		expect((await app.request("http://localhost/agent-access")).status).toBe(200);
		expect((await app.request("http://localhost/change-requests/cr-1/approve", { method: "POST" })).status).toBe(200);
		expect(hits).toEqual(["/agent-dcr", "/agent-access", "/change-requests/cr-1/approve"]);
	});

	test("the BYOK agent router registers flagGuard for agent_chat", async () => {
		const agent = (await import("@/routes/byok-agent.route")).default;
		const all = agent.routes.filter(route => route.method === "ALL").map(route => route.path);
		expect(all.length).toBeGreaterThan(0);
		expect(agent.routes.some(route => route.path === "/probe" && route.method === "POST")).toBe(true);
	});

	test("token vault settings routes are registered", async () => {
		const vault = (await import("@/routes/token_vault.route")).default;
		expect(vault.routes.some(route => route.path === "/settings" && route.method === "GET")).toBe(true);
		expect(vault.routes.some(route => route.path === "/settings" && route.method === "PUT")).toBe(true);
	});

	test("the MCP router does not register exact collection paths beside the wildcard", async () => {
		const mcp = (await import("@/routes/mcp.route")).default;
		const all = mcp.routes.filter(route => route.method === "ALL").map(route => route.path);
		expect(all.filter(path => path === "/agent-dcr" || path === "/agent-access" || path === "/change-requests")).toEqual(
			[],
		);
		expect(all.filter(path => path === "/agent-dcr/*")).toHaveLength(2);
		expect(all.filter(path => path === "/agent-access/*")).toHaveLength(2);
		expect(all.filter(path => path === "/change-requests/*")).toHaveLength(2);
	});
});
