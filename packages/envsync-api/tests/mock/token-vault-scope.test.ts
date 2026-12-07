import { describe, expect, test } from "bun:test";

import {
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
});
