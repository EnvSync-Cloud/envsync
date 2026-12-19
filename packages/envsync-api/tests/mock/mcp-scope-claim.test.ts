import { afterEach, describe, expect, test } from "bun:test";

import {
	isKnownScope,
	MCP_OAUTH_SCOPES,
	readScopeClaim,
	stepUpAuthorizeUrl,
	tokenHasMcpScope,
} from "@/services/mcp/mcp-scopes";
import { config } from "@/utils/env";

const originalPublicUrl = config.ATRIUM_PUBLIC_URL;
const originalIssuer = config.ATRIUM_ISSUER;

afterEach(() => {
	config.ATRIUM_PUBLIC_URL = originalPublicUrl;
	config.ATRIUM_ISSUER = originalIssuer;
});

describe("mcp scope claim parser", () => {
	test("unusable scope claims are missing", () => {
		expect(readScopeClaim(undefined)).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim(null)).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim(42)).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim({ scope: "mcp:access.read" })).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim("")).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim("   ")).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim([])).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim("scope_consent")).toEqual({ ok: false, reason: "missing" });
		expect(readScopeClaim(["scope_consent"])).toEqual({ ok: false, reason: "missing" });
	});

	test("malformed and unknown scopes fail closed", () => {
		expect(readScopeClaim("*")).toEqual({ ok: false, reason: "malformed" });
		expect(readScopeClaim("mcp:access.read *")).toEqual({ ok: false, reason: "malformed" });
		expect(readScopeClaim(["mcp:access.read", "*"])).toEqual({ ok: false, reason: "malformed" });
		expect(readScopeClaim(["mcp:access.read", ""])).toEqual({ ok: false, reason: "malformed" });
		expect(readScopeClaim(["mcp:access.read", 42])).toEqual({ ok: false, reason: "malformed" });
		expect(readScopeClaim("mcp:bad/scope")).toEqual({ ok: false, reason: "malformed" });
		expect(readScopeClaim("not-a-real-scope")).toEqual({ ok: false, reason: "unknown" });
		expect(readScopeClaim("mcp:bogus.read")).toEqual({ ok: false, reason: "unknown" });
		expect(readScopeClaim("mcp:projects.read mcp:bogus.read")).toEqual({ ok: false, reason: "unknown" });
		expect(readScopeClaim(["mcp:projects.read", "mcp:bogus.read"])).toEqual({
			ok: false,
			reason: "unknown",
		});
		expect(readScopeClaim(["openid", "not-a-real-scope"])).toEqual({ ok: false, reason: "unknown" });
		expect(readScopeClaim("openid scope_consent mcp:projects.read")).toEqual({
			ok: true,
			scopes: ["openid", "mcp:projects.read"],
		});
		expect(readScopeClaim(["openid", "scope_consent", "mcp:projects.read"])).toEqual({
			ok: true,
			scopes: ["openid", "mcp:projects.read"],
		});
	});

	test("known scopes and the mcp prefix", () => {
		expect(tokenHasMcpScope(["openid"])).toBe(false);
		expect(tokenHasMcpScope(["profile"])).toBe(false);
		expect(tokenHasMcpScope(["email"])).toBe(false);
		expect(tokenHasMcpScope(["openid", "profile", "email", "token_vault"])).toBe(false);
		expect(tokenHasMcpScope(["step_up"])).toBe(false);
		expect(tokenHasMcpScope([])).toBe(false);
		expect(tokenHasMcpScope(["step_up", "mcp:secrets.read"])).toBe(true);
		expect(tokenHasMcpScope(["mcp:access.read"])).toBe(true);
		expect(tokenHasMcpScope(["openid", "mcp:guide.read"])).toBe(true);
		for (const scope of MCP_OAUTH_SCOPES) {
			expect(isKnownScope(scope)).toBe(true);
		}
		expect(isKnownScope("token_vault")).toBe(true);
		expect(isKnownScope("mcp:*")).toBe(false);
		expect(isKnownScope("mcp:bogus.read")).toBe(false);
		expect(isKnownScope("")).toBe(false);
		expect(isKnownScope(42)).toBe(false);
		expect(isKnownScope(null)).toBe(false);
	});

	test("step-up authorize url has no client id", () => {
		config.ATRIUM_PUBLIC_URL = "https://atrium.example.test/";
		expect(stepUpAuthorizeUrl()).toBe(
			"https://atrium.example.test/oauth/authorize?prompt=login&max_age=0&scope=step_up",
		);
		const url = stepUpAuthorizeUrl();
		expect(url).toContain("prompt=login");
		expect(url).toContain("max_age=0");
		expect(url).toContain("scope=step_up");
		expect(url).not.toContain("client_id");
		expect(url).not.toContain("redirect_uri");
		expect(url).not.toContain("response_type");

		config.ATRIUM_PUBLIC_URL = "";
		config.ATRIUM_ISSUER = "https://issuer.example.test/";
		expect(stepUpAuthorizeUrl()).toBe(
			"https://issuer.example.test/oauth/authorize?prompt=login&max_age=0&scope=step_up",
		);
	});
});
