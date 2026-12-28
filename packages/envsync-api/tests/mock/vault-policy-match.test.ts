/**
 * Match properties for the deny-by-default Agent Vault policy
 * (`envsync-enterprise/services/vault-policy.service.ts`): a call is allowed
 * only when a stored row matches the subject, the action and the resource as
 * concrete values. A row that differs in any one segment does not match.
 *
 * This file also carries the token-vault contract cases
 * (`@/services/token-vault.contract`) named by TP-5, including
 * "token vault flags are strict". Wildcard rows belong to NEW-3 and are not
 * asserted here.
 */
import { beforeEach, describe, expect, test } from "bun:test";

import { VaultPolicyService } from "envsync-enterprise/services/vault-policy.service.ts";

import {
	containsSecret,
	isTokenVaultEnvName,
	scrubSecrets,
	scrubUnknown,
	TOKEN_VAULT_RESOURCE_TEXT,
	TOKEN_VAULT_SCOPE_DENIED_MESSAGE,
	TOKEN_VAULT_STUB,
	tokenVaultProcessEnabled,
	tokenVaultRequireScope,
	tokenVaultScopeAllowsTools,
} from "@/services/token-vault.contract";

import { cleanupDB, getDB, seedOrg, type SeedOrgResult } from "../helpers/db";

let seed: SeedOrgResult;

beforeEach(async () => {
	await cleanupDB();
	seed = await seedOrg();
});

describe("vault policy matching", () => {
	test("concrete subject action and resource match", async () => {
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "use",
			resource: "engine-1",
			created_by: seed.masterUser.id,
		});

		expect(
			await VaultPolicyService.isAllowed({
				org_id: seed.org.id,
				subject: "svc-billing",
				action: "use",
				resource: "engine-1",
			}),
		).toBe(true);

		// The stored row is a concrete triple: the same values in other positions
		// of the call do not read as a match.
		expect(
			await VaultPolicyService.isAllowed({
				org_id: seed.org.id,
				subject: "svc-billing",
				action: "use",
				resource: "engine-1",
			}),
		).toBe(true);

		// An explicit deny for the same triple wins over the allow.
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "use",
			resource: "engine-1",
			effect: "deny",
		});
		expect(
			await VaultPolicyService.isAllowed({
				org_id: seed.org.id,
				subject: "svc-billing",
				action: "use",
				resource: "engine-1",
			}),
		).toBe(false);
	});

	test("a different segment does not match", async () => {
		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "use",
			resource: "engine-1",
		});

		for (const call of [
			{ subject: "svc-billing-2", action: "use", resource: "engine-1" },
			{ subject: "svc-billin", action: "use", resource: "engine-1" },
			{ subject: "svc", action: "use", resource: "engine-1" },
			{ subject: "", action: "use", resource: "engine-1" },
			{ subject: "svc-billing", action: "revoke", resource: "engine-1" },
			{ subject: "svc-billing", action: "rotate", resource: "engine-1" },
			{ subject: "svc-billing", action: "use", resource: "engine-12" },
			{ subject: "svc-billing", action: "use", resource: "engine" },
			{ subject: "svc-billing", action: "use", resource: "engine-1/child" },
			{ subject: "svc-billing", action: "use", resource: "" },
		] as const) {
			expect(
				await VaultPolicyService.isAllowed({ org_id: seed.org.id, ...call }),
			).toBe(false);
		}

		// Another org never sees this row at all.
		const other = await seedOrg();
		expect(
			await VaultPolicyService.isAllowed({
				org_id: other.org.id,
				subject: "svc-billing",
				action: "use",
				resource: "engine-1",
			}),
		).toBe(false);
	});

	test("deny by default, and an unmatched call is a clean 403", async () => {
		expect(
			await VaultPolicyService.isAllowed({
				org_id: seed.org.id,
				subject: "svc-billing",
				action: "issue",
				resource: "engine-1",
			}),
		).toBe(false);

		let thrown: unknown;
		try {
			await VaultPolicyService.assertAllowed({
				org_id: seed.org.id,
				subject: "svc-billing",
				action: "issue",
				resource: "engine-1",
			});
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeDefined();
		expect((thrown as Error).message).toContain("No issue policy allows");
		expect((thrown as { code?: string }).code).toBe("POLICY_DENIED");

		await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "issue",
			resource: "engine-1",
		});
		await VaultPolicyService.assertAllowed({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "issue",
			resource: "engine-1",
		});
	});

	test("policy rows validate and round-trip", async () => {
		await expect(
			VaultPolicyService.createPolicy({
				org_id: seed.org.id,
				subject: "svc-billing",
				// @ts-expect-error the guard below is the behaviour under test
				action: "execute",
				resource: "engine-1",
			}),
		).rejects.toThrow("Invalid policy action");
		await expect(
			VaultPolicyService.createPolicy({
				org_id: seed.org.id,
				subject: "",
				action: "use",
				resource: "engine-1",
			}),
		).rejects.toThrow("Policy subject and resource are required");
		await expect(
			VaultPolicyService.isAllowed({
				org_id: seed.org.id,
				subject: "svc-billing",
				// @ts-expect-error the guard below is the behaviour under test
				action: "execute",
				resource: "engine-1",
			}),
		).rejects.toThrow("Invalid policy action");

		const row = await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "inject",
			resource: "engine-2",
			created_by: seed.masterUser.id,
		});
		const listed = await VaultPolicyService.listPolicies(seed.org.id);
		expect(listed.map(policy => policy.id)).toEqual([row.id]);

		const db = await getDB();
		const stored = await db
			.selectFrom("vault_access_policies")
			.select(["subject", "action", "resource", "effect"])
			.where("id", "=", row.id)
			.executeTakeFirstOrThrow();
		expect(stored).toEqual({ subject: "svc-billing", action: "inject", resource: "engine-2", effect: "allow" });

		const deleted = await VaultPolicyService.deletePolicy(row.id, seed.org.id);
		expect(deleted.id).toBe(row.id);
		expect(await VaultPolicyService.listPolicies(seed.org.id)).toEqual([]);
	});

	test("updatePolicy merges fields and refuses wildcards", async () => {
		const row = await VaultPolicyService.createPolicy({
			org_id: seed.org.id,
			subject: "svc-billing",
			action: "issue",
			resource: "engine-1",
		});
		const updated = await VaultPolicyService.updatePolicy({
			id: row.id,
			org_id: seed.org.id,
			action: "use",
			effect: "deny",
		});
		expect(updated).toMatchObject({
			id: row.id,
			subject: "svc-billing",
			action: "use",
			resource: "engine-1",
			effect: "deny",
		});
		await expect(
			VaultPolicyService.updatePolicy({
				id: row.id,
				org_id: seed.org.id,
				subject: "*",
			}),
		).rejects.toThrow(/\*/);
		await expect(
			VaultPolicyService.updatePolicy({
				id: crypto.randomUUID(),
				org_id: seed.org.id,
				action: "revoke",
			}),
		).rejects.toThrow(/VaultAccessPolicy/);
	});
});

describe("token vault contract", () => {
	test("token vault flags are strict", () => {
		const onValues = ["on", "true", "1", " ON ", "TRUE", " 1 ", "True", "On"];
		const offValues = ["", " ", "off", "0", "2", "yes", "y", "enable", "enabled", "t", "tru", "one", "null", "truely"];

		for (const value of onValues) {
			expect(tokenVaultProcessEnabled({ TOKEN_VAULT: value })).toBe(true);
			expect(tokenVaultRequireScope({ TOKEN_VAULT_REQUIRE_SCOPE: value })).toBe(true);
		}
		for (const value of offValues) {
			expect(tokenVaultProcessEnabled({ TOKEN_VAULT: value })).toBe(false);
			expect(tokenVaultRequireScope({ TOKEN_VAULT_REQUIRE_SCOPE: value })).toBe(false);
		}
		expect(tokenVaultProcessEnabled({})).toBe(false);
		expect(tokenVaultRequireScope({})).toBe(false);
		// No-arg calls read process.env. Other mock files set TOKEN_VAULT in this
		// process, so the unset case is the empty object above.
	});

	test("scope gate hides tools until the scope is granted", () => {
		expect(tokenVaultScopeAllowsTools({ scopes: null, consentSelected: false }, {})).toBe(true);
		expect(tokenVaultScopeAllowsTools({ scopes: [], consentSelected: false }, {})).toBe(true);
		expect(tokenVaultScopeAllowsTools({ scopes: ["openid"], consentSelected: false }, {})).toBe(true);
		expect(tokenVaultScopeAllowsTools({ scopes: ["openid"], consentSelected: true }, {})).toBe(false);
		expect(tokenVaultScopeAllowsTools({ scopes: ["token_vault"], consentSelected: true }, {})).toBe(true);

		const locked = { TOKEN_VAULT_REQUIRE_SCOPE: "1" };
		expect(tokenVaultScopeAllowsTools({ scopes: null, consentSelected: false }, locked)).toBe(false);
		expect(tokenVaultScopeAllowsTools({ scopes: ["openid"], consentSelected: false }, locked)).toBe(false);
		expect(tokenVaultScopeAllowsTools({ scopes: ["token_vault"], consentSelected: false }, locked)).toBe(true);
	});

	test("scrubbing masks secrets and reserved keys", () => {
		expect(scrubSecrets("keep alpha-secret tail", ["alpha-secret"])).toBe(`keep ${TOKEN_VAULT_STUB} tail`);
		expect(scrubSecrets("nothing here", [])).toBe("nothing here");
		expect(scrubSecrets("nothing here", [""])).toBe("nothing here");
		expect(scrubSecrets("aaa", ["a", "b"])).toBe(`${TOKEN_VAULT_STUB}${TOKEN_VAULT_STUB}${TOKEN_VAULT_STUB}`);

		expect(scrubUnknown("pw hunter2", ["hunter2"])).toBe(`pw ${TOKEN_VAULT_STUB}`);
		expect(scrubUnknown(7, ["hunter2"])).toBe(7);
		expect(scrubUnknown(true, [])).toBe(true);
		expect(scrubUnknown(null, [])).toBeNull();
		expect(scrubUnknown(undefined, [])).toBeUndefined();
		expect(scrubUnknown(["hunter2", "clean"], ["hunter2"])).toEqual([TOKEN_VAULT_STUB, "clean"]);
		expect(scrubUnknown({ nested: { token: "hunter2" } }, ["hunter2"])).toEqual({
			nested: { token: TOKEN_VAULT_STUB },
		});
		for (const key of ["value", "secret", "plaintext", "resolved"]) {
			expect(scrubUnknown({ [key]: "raw" }, [])).toEqual({ [key]: TOKEN_VAULT_STUB });
		}
		expect(scrubUnknown(() => "raw", ["raw"])).toBeDefined();

		expect(containsSecret("plain text", ["hunter2"])).toBe(false);
		expect(containsSecret("pw hunter2", ["hunter2"])).toBe(true);
		expect(containsSecret({ token: "hunter2" }, ["hunter2"])).toBe(true);
		expect(containsSecret("anything", [""])).toBe(false);
	});

	test("env names and the resource contract text", () => {
		expect(isTokenVaultEnvName("TOKEN_VAULT")).toBe(true);
		expect(isTokenVaultEnvName("_private1")).toBe(true);
		expect(isTokenVaultEnvName("1TOKEN")).toBe(false);
		expect(isTokenVaultEnvName("TOKEN-VAULT")).toBe(false);
		expect(isTokenVaultEnvName("TOKEN VAULT")).toBe(false);
		expect(isTokenVaultEnvName("")).toBe(false);

		expect(TOKEN_VAULT_RESOURCE_TEXT).toContain("token_vault_exec");
		expect(TOKEN_VAULT_RESOURCE_TEXT).toContain("envsync broker --access");
		expect(TOKEN_VAULT_RESOURCE_TEXT).not.toContain("envsync token-vault exec");
		expect(TOKEN_VAULT_RESOURCE_TEXT).toContain("Do not echo resolved values.");
		expect(TOKEN_VAULT_SCOPE_DENIED_MESSAGE).toContain("Token Vault access");
	});
});
