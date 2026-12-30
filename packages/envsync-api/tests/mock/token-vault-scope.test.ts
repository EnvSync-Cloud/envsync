import { describe, expect, test } from "bun:test";

import {
	tokenVaultExecEnabled,
	tokenVaultRequireScope,
	tokenVaultScopeAllowsTools,
} from "@/services/token-vault.contract";

describe("token vault scope gate", () => {
	test("keeps sessions without a scope claim until the flag is on", () => {
		expect(tokenVaultRequireScope({})).toBe(false);
		expect(tokenVaultRequireScope({ TOKEN_VAULT_REQUIRE_SCOPE: "off" })).toBe(false);
		expect(tokenVaultRequireScope({ TOKEN_VAULT_REQUIRE_SCOPE: " TRUE " })).toBe(true);

		expect(tokenVaultScopeAllowsTools({ scopes: null, consentSelected: false }, {})).toBe(true);
		expect(
			tokenVaultScopeAllowsTools(
				{ scopes: ["openid", "profile", "email"], consentSelected: false },
				{},
			),
		).toBe(true);
		expect(tokenVaultScopeAllowsTools({ scopes: [], consentSelected: false }, {})).toBe(true);
		expect(tokenVaultScopeAllowsTools({ scopes: ["openid"], consentSelected: true }, {})).toBe(
			false,
		);
		expect(
			tokenVaultScopeAllowsTools({ scopes: ["openid", "token_vault"], consentSelected: true }, {}),
		).toBe(true);
		expect(
			tokenVaultScopeAllowsTools(
				{ scopes: "openid token_vault".split(" "), consentSelected: false },
				{},
			),
		).toBe(true);

		const locked = { TOKEN_VAULT_REQUIRE_SCOPE: "on" };
		expect(tokenVaultScopeAllowsTools({ scopes: null, consentSelected: false }, locked)).toBe(
			false,
		);
		expect(
			tokenVaultScopeAllowsTools({ scopes: ["openid", "profile"], consentSelected: false }, locked),
		).toBe(false);
		expect(
			tokenVaultScopeAllowsTools({ scopes: ["token_vault"], consentSelected: false }, locked),
		).toBe(true);
	});

	test("exec stays off unless TOKEN_VAULT_EXEC is on, true, or 1", () => {
		expect(tokenVaultExecEnabled({})).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT: "on" })).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: "" })).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: "off" })).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: "yes" })).toBe(false);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT: "on", TOKEN_VAULT_EXEC: "on" })).toBe(true);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: " TRUE " })).toBe(true);
		expect(tokenVaultExecEnabled({ TOKEN_VAULT_EXEC: "1" })).toBe(true);
	});
});
