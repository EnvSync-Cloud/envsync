import { afterEach, describe, expect, test } from "bun:test";

import { IdentityTraitTestOverrides } from "@/services/flagsmith-identity-traits";
import { OrgFeatureGrantService } from "@/services/org-feature-grant.service";

import { EditionPolicyService } from "@/services/edition-policy.service";
import {
	documentForPlan,
	exceptionsAgainstPlan,
	HostedEntitlementOverrides,
	HostedEntitlementService,
	mergeHostedGrant,
	planWithoutFlagsmithDocument,
	resolveHostedDocument,
	type EntitlementDocument,
} from "@/services/hosted-entitlement";
import { emptyControls } from "@/services/entitlement.types";
import { eeFeaturesForPlan, limitsForPlan } from "@/services/plan.catalog";
import { config } from "@/utils/env";

afterEach(() => {
	HostedEntitlementOverrides.store = null;
	EditionPolicyService.clearTestOverrides();
	OrgFeatureGrantService.clearTestOverrides();
	IdentityTraitTestOverrides.resolve = null;
});

function flags(partial: EntitlementDocument["flags"]): EntitlementDocument {
	return { flags: partial };
}

describe("planWithoutFlagsmithDocument", () => {
	const previous = process.env.NODE_ENV;

	afterEach(() => {
		process.env.NODE_ENV = previous;
	});

	test("production with no row is the developer plan", () => {
		process.env.NODE_ENV = "production";
		const resolved = planWithoutFlagsmithDocument(null);
		expect(resolved.plan).toBe("developer");
		expect(resolved.features).toEqual([]);
	});

	test("production keeps an automatic signup row on the developer plan", () => {
		process.env.NODE_ENV = "production";
		const resolved = planWithoutFlagsmithDocument({
			plan: "developer",
			features: [],
			limits: null,
			overlay_features: [],
			source: "hosted_dashboard",
		});
		expect(resolved.plan).toBe("developer");
		expect(resolved.features).toEqual([]);
	});

	test("local and CI ignore the automatic signup row and keep the suite ceiling", () => {
		process.env.NODE_ENV = "development";
		const resolved = planWithoutFlagsmithDocument({
			plan: "developer",
			features: [],
			limits: null,
			overlay_features: [],
			source: "hosted_signup",
		});
		expect(resolved.plan).toBe("enterprise");
		expect(resolved.features).toEqual(expect.arrayContaining([
			"kms",
			"rotation",
			"agentic_vault",
			"agent_chat",
			"mcp_server",
			"project_integrations",
		]));
	});

	test("an explicit seed grant is kept outside production", () => {
		process.env.NODE_ENV = "development";
		const resolved = planWithoutFlagsmithDocument({
			plan: "plus",
			features: ["oidc"],
			limits: null,
			overlay_features: [],
			source: "seed",
		});
		expect(resolved.plan).toBe("plus");
		expect(resolved.features).toContain("oidc");
		expect(resolved.features).not.toContain("agentic_vault");
	});
});

describe("resolveHostedDocument", () => {
	test("a missing identity is the developer plan with every feature off", () => {
		const resolved = resolveHostedDocument(null);
		expect(resolved.plan).toBe("developer");
		expect(resolved.features).toEqual([]);
		expect(resolved.limits.max_projects).toBe(5);
		expect(resolved.limits.change_requests).toBe(false);
		expect(resolved.source).toBe("hosted_default");
	});

	test("a plus plan keeps catalog caps and turns on only the enabled checkboxes", () => {
		const resolved = resolveHostedDocument(flags({
			plan: { enabled: true, value: "plus" },
			max_members: { enabled: false, value: "12" },
			oidc: { enabled: true, value: null },
			saml: { enabled: true, value: null },
			integrations: { enabled: true, value: null },
			rotation: { enabled: true, value: null },
			change_requests: { enabled: true, value: null },
			agentic_vault: { enabled: true, value: null },
			mcp_server: { enabled: false, value: null },
			project_integrations: { enabled: false, value: null },
		}));
		expect(resolved.plan).toBe("plus");
		expect(resolved.limits.max_members).toBe(12);
		expect(resolved.limits.max_projects).toBeNull();
		expect(resolved.features).toEqual(expect.arrayContaining(["oidc", "saml", "integrations", "rotation", "agentic_vault"]));
		expect(resolved.features).not.toContain("mcp_server");
		expect(resolved.features).not.toContain("project_integrations");
		expect(resolved.limits.sso).toBe(true);
		expect(resolved.limits.change_requests).toBe(true);
	});

	test("unlimited clears a numeric cap", () => {
		const resolved = resolveHostedDocument(flags({
			plan: { enabled: true, value: "developer" },
			max_projects: { enabled: false, value: "unlimited" },
		}));
		expect(resolved.limits.max_projects).toBeNull();
	});
});

describe("removeIdentity", () => {
	test("hosted deletion removes the organisation identity", async () => {
		const removed: string[] = [];
		HostedEntitlementOverrides.store = {
			read: async () => null,
			write: async () => undefined,
			remove: async (orgId) => {
				removed.push(orgId);
			},
		};
		EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "hosted" });
		await HostedEntitlementService.removeIdentity("org_delete");
		expect(removed).toEqual(["org_delete"]);
	});

	test("self-host deletion leaves Flagsmith alone", async () => {
		const removed: string[] = [];
		HostedEntitlementOverrides.store = {
			read: async () => null,
			write: async () => undefined,
			remove: async (orgId) => {
				removed.push(orgId);
			},
		};
		EditionPolicyService.setTestOverrides({ edition: "enterprise", deployment_mode: "selfhosted" });
		await HostedEntitlementService.removeIdentity("org_self");
		expect(removed).toEqual([]);
	});
});

describe("HostedEntitlementService.save", () => {
	test("writes the Flagsmith identity and the DB grant", async () => {
		const written: EntitlementDocument[] = [];
		HostedEntitlementOverrides.store = {
			read: async () => null,
			write: async (_orgId, document) => {
				written.push(document);
			},
		};
		OrgFeatureGrantService.setTestOverrides({ grant: null });
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		const view = await HostedEntitlementService.save("org-plus", { plan: "plus", source: "support" });
		expect(view.plan).toBe("plus");
		expect(written).toHaveLength(1);
		const grant = await OrgFeatureGrantService.getGrant("org-plus");
		expect(grant?.plan).toBe("plus");
	});

	test("hung readDocument does not rebase a save onto catalog caps", async () => {
		const catalogMembers = String(limitsForPlan("plus", "hosted").max_members);
		const plus = documentForPlan(
			"plus",
			eeFeaturesForPlan("plus"),
			{ ...limitsForPlan("plus", "hosted"), max_members: 100 },
			emptyControls(),
		);
		expect(plus.flags.max_members?.value).toBe("100");
		expect(catalogMembers).toBe("30");
		const written: EntitlementDocument[] = [];
		HostedEntitlementOverrides.store = {
			read: async () => plus,
			write: async (_orgId, document) => {
				written.push(document);
			},
		};
		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: "org-plus",
				plan: "plus",
				features: eeFeaturesForPlan("plus"),
				limits: null,
				overlay_features: [],
				source: "billing",
				updated_by: null,
				created_at: new Date().toISOString(),
				updated_at: new Date().toISOString(),
			},
		});
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		const previousTimeout = config.FLAGSMITH_TIMEOUT_MS;
		config.FLAGSMITH_TIMEOUT_MS = 250;
		IdentityTraitTestOverrides.resolve = () => new Promise(() => {});
		try {
			await HostedEntitlementService.save("org-plus", { overlay_features: ["certificates"] });
			expect(written).toHaveLength(1);
			expect(written[0]?.flags.max_members).toEqual({ enabled: false, value: "100" });
			expect(written[0]?.flags.max_members?.value).not.toBe(catalogMembers);
		} finally {
			config.FLAGSMITH_TIMEOUT_MS = previousTimeout;
		}
	});

	test("an unreadable administrative snapshot refuses the save", async () => {
		let writes = 0;
		HostedEntitlementOverrides.store = {
			read: async () => {
				throw Object.assign(new Error("Flagsmith returned an unreadable body."), {
					statusCode: 502,
					code: "FLAGSMITH_UNAVAILABLE",
				});
			},
			write: async () => {
				writes += 1;
			},
		};
		OrgFeatureGrantService.setTestOverrides({
			grant: {
				org_id: "org-plus",
				plan: "plus",
				features: eeFeaturesForPlan("plus"),
				limits: null,
				overlay_features: [],
				source: "billing",
				updated_by: null,
				created_at: new Date().toISOString(),
				updated_at: new Date().toISOString(),
			},
			replaceError: new Error("grant must not be replaced"),
		});
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		await expect(HostedEntitlementService.save("org-plus", { overlay_features: ["certificates"] })).rejects.toMatchObject({
			code: "FLAGSMITH_UNAVAILABLE",
		});
		expect(writes).toBe(0);
	});

	test("a DB grant failure leaves Flagsmith untouched", async () => {
		let writes = 0;
		HostedEntitlementOverrides.store = {
			read: async () => null,
			write: async () => {
				writes += 1;
			},
		};
		OrgFeatureGrantService.setTestOverrides({
			grant: null,
			replaceError: new Error("postgres unavailable"),
		});
		EditionPolicyService.setTestOverrides({ deployment_mode: "hosted" });
		await expect(HostedEntitlementService.save("org-plus", { plan: "plus" })).rejects.toThrow("postgres unavailable");
		expect(writes).toBe(0);
	});
});

describe("HostedEntitlementService.readDocument", () => {
	test("a hung trait lookup returns null inside the deadline", async () => {
		const previousTimeout = config.FLAGSMITH_TIMEOUT_MS;
		const timeoutMs = 250;
		config.FLAGSMITH_TIMEOUT_MS = timeoutMs;
		IdentityTraitTestOverrides.resolve = () => new Promise(() => {});
		try {
			const started = Date.now();
			const document = await HostedEntitlementService.readDocument("org-hang");
			expect(document).toBeNull();
			expect(Date.now() - started).toBeLessThan(timeoutMs + 750);
		} finally {
			config.FLAGSMITH_TIMEOUT_MS = previousTimeout;
		}
	});
});

describe("mergeHostedGrant", () => {
	test("picking plus writes the catalog and leaves the control flags off", () => {
		const current = resolveHostedDocument(null);
		const document = mergeHostedGrant(current, { plan: "plus" });
		const resolved = resolveHostedDocument(document);
		expect(resolved.plan).toBe("plus");
		expect(resolved.limits.max_members).toBe(limitsForPlan("plus", "hosted").max_members);
		expect(resolved.features).toEqual(expect.arrayContaining(eeFeaturesForPlan("plus")));
		expect(resolved.features).not.toContain("agentic_vault");
		expect(resolved.features).not.toContain("agent_chat");
		expect(document.flags.agentic_vault?.enabled).toBe(false);
		expect(document.flags.agent_chat?.enabled).toBe(false);
	});

	test("a plain plus grant has no identity exceptions", () => {
		const document = mergeHostedGrant(resolveHostedDocument(null), { plan: "plus" });
		expect(exceptionsAgainstPlan(document).flags).toEqual({});
	});

	test("a control and a changed cap are the only exceptions", () => {
		const plus = resolveHostedDocument(documentForPlan(
			"plus",
			eeFeaturesForPlan("plus"),
			limitsForPlan("plus", "hosted"),
			emptyControls(),
		));
		const document = mergeHostedGrant(plus, {
			controls: { agentic_vault: true },
			limits: { max_projects: 3 },
		});
		const exceptions = exceptionsAgainstPlan(document).flags;
		expect(Object.keys(exceptions).sort()).toEqual(["agentic_vault", "max_projects"]);
		expect(exceptions.agentic_vault?.enabled).toBe(true);
		expect(exceptions.max_projects?.value).toBe("3");
	});

	test("a later save can turn one control on without changing the plan", () => {
		const plus = resolveHostedDocument(documentForPlan(
			"plus",
			eeFeaturesForPlan("plus"),
			limitsForPlan("plus", "hosted"),
			emptyControls(),
		));
		const document = mergeHostedGrant(plus, {
			controls: { agentic_vault: true },
			limits: { max_projects: 3 },
		});
		const resolved = resolveHostedDocument(document);
		expect(resolved.plan).toBe("plus");
		expect(resolved.limits.max_projects).toBe(3);
		expect(resolved.features).toContain("agentic_vault");
		expect(resolved.features).not.toContain("mcp_server");
	});
});
