import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Hono } from "hono";

import { AppError } from "@/libs/errors";
import * as atriumSocial from "@/helpers/atrium-social";
import * as userServiceModule from "@/services/user.service";
import { UserService } from "@/services/user.service";
import * as orgProvisioningModule from "@/services/organization-provisioning.service";
import {
	issueSocialContinueToken,
	readSocialContinueToken,
	useSingleUseStoreForTests,
} from "@/helpers/social-continue";
import { bindBrowserSession } from "@/helpers/web-session";
import * as socialSelectionModule from "@/helpers/social-selection";
import * as identityModule from "@/helpers/identity";
import * as jwtModule from "@/helpers/jwt";
import * as dpopModule from "@/helpers/dpop";
import * as sessionDeviceModule from "@/services/session-device.service";

import { testRequest } from "../helpers/request";

const DIR_SUB = "atrium-user-id-abc";
const EMAIL = "ada@example.com";

const emptyProfile = {
	provider: "github",
	user_id: DIR_SUB,
	subject: "11423",
	email: EMAIL,
	email_verified: true,
	given_name: "Ada",
	family_name: "Lovelace",
	error_code: "",
};

function membership(id: string, name = "Alpha") {
	return {
		user_id: id,
		org_id: `org-${id}`,
		org_name: name,
		org_slug: name.toLowerCase(),
		role_id: "role-1",
		role_name: "Admin",
		is_admin: true,
		is_master: false,
		is_active: true,
		is_current: false,
	};
}

beforeEach(() => {
	spyOn(userServiceModule.UserService, "listMembershipSummariesByIdpId");
	spyOn(userServiceModule.UserService, "touchLastLogin");
});

afterEach(() => {
	(UserService.listMembershipSummariesByIdpId as any).mockRestore?.();
	(UserService.touchLastLogin as any).mockRestore?.();
});

describe("POST /api/auth/social/continue", () => {
	test("error_code on the ticket is surfaced without a membership lookup", async () => {
		const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue({
			...emptyProfile,
			user_id: "",
			error_code: "email_in_use",
		});
		const listSpy = (UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
		try {
			const response = await testRequest("/api/auth/social/continue", {
				method: "POST",
				body: { ticket: "T1" },
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.status).toBe("error");
			expect(body.error_code).toBe("email_in_use");
			expect(body.email).toBe(EMAIL);
			expect(listSpy).not.toHaveBeenCalled();
		} finally {
			exchange.mockRestore();
		}
	});

	test("unverified email is treated as an error even when user_id is present", async () => {
		const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue({
			...emptyProfile,
			email_verified: false,
		});
		try {
			const response = await testRequest("/api/auth/social/continue", {
				method: "POST",
				body: { ticket: "T2" },
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.status).toBe("error");
			expect(body.error_code).toBe("email_missing");
		} finally {
			exchange.mockRestore();
		}
	});

	test.each(["github", "google"] as const)(
		"%s with zero memberships returns onboard and does not sign in",
		async (provider) => {
			const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue({
				...emptyProfile,
				provider,
			});
			(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
			try {
				const response = await testRequest("/api/auth/social/continue", {
					method: "POST",
					body: { ticket: `ticket-${provider}` },
				});
				expect(response.status).toBe(200);
				const body = await response.json();
				expect(body.status).toBe("onboard");
				expect(body.provider).toBe(provider);
				expect(body.user_id).toBe(DIR_SUB);
				expect(typeof body.continue_token).toBe("string");
			} finally {
				exchange.mockRestore();
			}
		},
	);

	test("a cancelled github return is an error and does not look up memberships", async () => {
		const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue({
			...emptyProfile,
			provider: "github",
			user_id: "",
			email: "",
			email_verified: false,
			error_code: "invalid_state",
		});
		const listSpy = (UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
		try {
			const response = await testRequest("/api/auth/social/continue", {
				method: "POST",
				body: { ticket: "cancelled" },
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.status).toBe("error");
			expect(body.provider).toBe("github");
			expect(body.error_code).toBe("invalid_state");
			expect(listSpy).not.toHaveBeenCalled();
		} finally {
			exchange.mockRestore();
		}
	});

	test("zero memberships returns onboard status with a continue token", async () => {
		const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue(emptyProfile);
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
		try {
			const response = await testRequest("/api/auth/social/continue", {
				method: "POST",
				body: { ticket: "T3" },
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.status).toBe("onboard");
			expect(body.user_id).toBe(DIR_SUB);
			expect(body.given_name).toBe("Ada");
			expect(typeof body.continue_token).toBe("string");
			const claims = readSocialContinueToken(body.continue_token);
			expect(claims).toEqual({ auth_service_id: DIR_SUB, email: EMAIL });
		} finally {
			exchange.mockRestore();
		}
	});

	test("one membership returns login status without a continue token", async () => {
		const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue(emptyProfile);
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([membership("u1")]);
		try {
			const response = await testRequest("/api/auth/social/continue", {
				method: "POST",
				body: { ticket: "T4" },
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.status).toBe("login");
			expect(body.memberships).toHaveLength(1);
			expect(body.memberships[0].user_id).toBe("u1");
			expect(body.continue_token).toBeUndefined();
		} finally {
			exchange.mockRestore();
		}
	});

	test("many memberships returns choose status with memberships and a continue token", async () => {
		const exchange = spyOn(atriumSocial, "exchangeAtriumSocialTicket").mockResolvedValue(emptyProfile);
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			membership("u1", "Alpha"),
			membership("u2", "Beta"),
		]);
		try {
			const response = await testRequest("/api/auth/social/continue", {
				method: "POST",
				body: { ticket: "T5" },
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.status).toBe("choose");
			expect(body.memberships.map((m: { user_id: string }) => m.user_id)).toEqual(["u1", "u2"]);
			expect(typeof body.continue_token).toBe("string");
		} finally {
			exchange.mockRestore();
		}
	});
});

describe("POST /api/auth/social/onboard", () => {
	test("rejects an invalid continue token", async () => {
		const response = await testRequest("/api/auth/social/onboard", {
			method: "POST",
			body: { continue_token: "garbage", organization_name: "Acme", full_name: "Ada L" },
		});
		expect(response.status).toBe(401);
		const body = await response.json();
		expect(body.code).toBe("SOCIAL_CONTINUE_INVALID");
	});

	test("refuses to provision a second org for a subject that already has memberships", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([membership("u1")]);
		const response = await testRequest("/api/auth/social/onboard", {
			method: "POST",
			body: { continue_token: token, organization_name: "Acme", full_name: "Ada L" },
		});
		expect(response.status).toBe(409);
		const body = await response.json();
		expect(body.code).toBe("SOCIAL_ONBOARD_ALREADY_MEMBER");
	});

	test("provisions an organization for the subject carried on the continue token", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
		const provision = spyOn(
			orgProvisioningModule.OrganizationProvisioningService,
			"createOrganizationForNewSocialIdentity",
		).mockResolvedValue({ org_id: "org-new", admin_role_id: "role-admin", user_id: "u-new" });
		try {
			const response = await testRequest("/api/auth/social/onboard", {
				method: "POST",
				body: {
					continue_token: token,
					organization_name: "Acme",
					full_name: "Ada Lovelace",
				},
			});
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body).toEqual({ ready: true, org_id: "org-new", user_id: "u-new" });
			expect(provision).toHaveBeenCalledWith({
				organizationName: "Acme",
				authServiceId: DIR_SUB,
				email: EMAIL,
				fullName: "Ada Lovelace",
			});
		} finally {
			provision.mockRestore();
		}
	});

	test("a continue token cannot be replayed for a second onboard", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
		const provision = spyOn(
			orgProvisioningModule.OrganizationProvisioningService,
			"createOrganizationForNewSocialIdentity",
		).mockResolvedValue({ org_id: "org-first", admin_role_id: "role-admin", user_id: "u-first" });
		try {
			const first = await testRequest("/api/auth/social/onboard", {
				method: "POST",
				body: { continue_token: token, organization_name: "Acme", full_name: "Ada L" },
			});
			expect(first.status).toBe(200);
			const replay = await testRequest("/api/auth/social/onboard", {
				method: "POST",
				body: { continue_token: token, organization_name: "Acme Two", full_name: "Ada L" },
			});
			expect(replay.status).toBe(401);
			expect((await replay.json()).code).toBe("SOCIAL_CONTINUE_INVALID");
			// The provisioning saga ran exactly once even though two requests
			// carried the same continue token.
			expect(provision).toHaveBeenCalledTimes(1);
		} finally {
			provision.mockRestore();
		}
	});
});

describe("POST /api/auth/social/select", () => {
	test("rejects an invalid continue token", async () => {
		const response = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: "garbage", user_id: "u1" },
		});
		expect(response.status).toBe(401);
	});

	test("refuses to pin a membership the subject does not own and does NOT burn the jti", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			membership("u1", "Alpha"),
			membership("u2", "Beta"),
		]);
		const wrong = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: "u-other" },
		});
		expect(wrong.status).toBe(403);
		expect((UserService.touchLastLogin as any)).not.toHaveBeenCalled();

		// Ownership probe did NOT burn the single-use jti — a real retry with a
		// valid membership id must still succeed. Previously the jti was claimed
		// before the ownership check, so this second call failed with 401.
		const ok = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: "u2" },
		});
		expect(ok.status).toBe(200);
		const body = await ok.json();
		expect(body.ready).toBe(true);
		expect(body.pin).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(body.pin).not.toContain("u2");
		const setCookie = ok.headers.get("set-cookie") ?? "";
		expect(setCookie).not.toContain("envsync_social_pin");
	});

	test("binds the choice to a server-side pin, not a cross-tab shared value", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			membership("u1", "Alpha"),
			membership("u2", "Beta"),
		]);
		const touch = (UserService.touchLastLogin as any).mockResolvedValue(undefined);
		const response = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: "u2" },
		});
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.ready).toBe(true);
		expect(body.pin).toMatch(/^[A-Za-z0-9_-]{43}$/);
		// `last_login` is not moved by /select. The pin id is the handoff.
		// The membership id and the directory subject stay off the wire, and
		// the response does not set a browser-wide pin cookie.
		expect(touch).not.toHaveBeenCalled();
		expect(body.pin).not.toContain("u2");
		const setCookie = response.headers.get("set-cookie") ?? "";
		expect(setCookie).not.toContain("envsync_social_pin");
	});

	test("a continue token is single-use across select/select retries once ownership passes", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			membership("u1"),
			membership("u2"),
		]);
		(UserService.touchLastLogin as any).mockResolvedValue(undefined);
		const first = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: "u1" },
		});
		expect(first.status).toBe(200);
		const replay = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: "u2" },
		});
		expect(replay.status).toBe(401);
		expect((await replay.json()).code).toBe("SOCIAL_CONTINUE_INVALID");
	});

	test("a single-use store outage is reported as 503, not 401", async () => {
		// Previously the Redis wrapper collapsed "key present" (replay) and
		// "connection failed" (outage) to the same `false` return, so an outage
		// surfaced as SOCIAL_CONTINUE_INVALID and told the user the link was
		// stale. The fix throws 503 for outage so retry UX is distinguishable.
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			membership("u1"),
			membership("u2"),
		]);
		useSingleUseStoreForTests({
			async claim() {
				throw new AppError(
					"Social continue store is unavailable",
					503,
					"SOCIAL_STORE_UNAVAILABLE",
				);
			},
			async release() {},
		});
		try {
			const response = await testRequest("/api/auth/social/select", {
				method: "POST",
				body: { continue_token: token, user_id: "u1" },
			});
			expect(response.status).toBe(503);
			const body = await response.json();
			expect(body.code).toBe("SOCIAL_STORE_UNAVAILABLE");
		} finally {
			// Restore the in-memory single-use Map the preload hook installs for
			// the suite. Passing null would hand control back to the real Redis
			// store and break every subsequent continue/select/onboard test.
			const restored = new Map<string, number>();
			useSingleUseStoreForTests({
				async claim(key, ttlSeconds) {
					const now = Date.now();
					const existing = restored.get(key);
					if (existing && existing > now) return false;
					restored.set(key, now + ttlSeconds * 1000);
					return true;
				},
				async release(key) {
					restored.delete(key);
				},
			});
		}
	});
});

describe("bindBrowserSession selection enforcement", () => {
	const ACCESS_TOKEN = "stub-access-token";
	const JKT = "stub-jkt-thumbprint";

	type BindOptions = { selection?: { sub: string; user_id: string } };

	type BindResult =
		| { ok: true; body: unknown }
		| { ok: false; code?: string; status: number; body: unknown };

	async function invokeBind(options: BindOptions): Promise<BindResult> {
		// Drive bindBrowserSession through a one-off Hono app rather than
		// hand-rolling a fake context. Hono's `setCookie` calls `c.header(...)`,
		// so real header plumbing is required to validate the active-membership
		// cookie / fail-closed error without surprises.
		const app = new Hono();
		app.post("/bind", async (c) => {
			try {
				const result = await bindBrowserSession(
					c,
					{ access_token: ACCESS_TOKEN, expires_in: 900 } as any,
					JKT,
					"Browser",
					options,
				);
				return c.json({ ok: true, ...result }, 200);
			} catch (err) {
				const code = (err as any)?.code;
				const status = (err as any)?.statusCode ?? 500;
				return c.json({ ok: false, code, message: (err as any)?.message ?? "" }, status);
			}
		});
		const res = await app.request("/bind", { method: "POST" });
		const body = await res.json();
		if (res.status === 200) {
			return { ok: true, body };
		}
		return {
			ok: false,
			status: res.status,
			code: (body as any)?.code,
			body,
		};
	}

	beforeEach(() => {
		spyOn(jwtModule, "verifyJWTToken").mockResolvedValue({
			sub: DIR_SUB,
			cnf: { jkt: JKT },
		} as any);
		spyOn(dpopModule, "confirmationThumbprint").mockReturnValue(JKT);
		spyOn(sessionDeviceModule.SessionDeviceService, "touch").mockResolvedValue("active" as any);
		spyOn(UserService, "listUsersByIdpId");
		spyOn(UserService, "resolveActiveMembershipByIdpId");
	});

	afterEach(() => {
		(jwtModule.verifyJWTToken as any).mockRestore?.();
		(dpopModule.confirmationThumbprint as any).mockRestore?.();
		(sessionDeviceModule.SessionDeviceService.touch as any).mockRestore?.();
		(UserService.listUsersByIdpId as any).mockRestore?.();
		(UserService.resolveActiveMembershipByIdpId as any).mockRestore?.();
	});

	test("subject mismatch between selection and verified token fails closed with 401", async () => {
		// A pin captured against another user's authorize `state` must not
		// attach to this exchange, even if the stored user_id happens to be an
		// active row on this subject.
		(UserService.listUsersByIdpId as any).mockResolvedValue([
			{ id: "u1", org_id: "org-u1", is_active: true } as any,
		]);
		const result = await invokeBind({
			selection: { sub: "atrium-other-sub", user_id: "u1" },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.code).toBe("SOCIAL_SELECTION_MISMATCH");
			expect(result.status).toBe(401);
		}
		expect((UserService.resolveActiveMembershipByIdpId as any)).not.toHaveBeenCalled();
	});

	test("selection user_id that is not an active membership of sub fails closed with 401", async () => {
		// The pin was valid when issued but the membership has since been
		// deactivated / removed. Previously this fell through to users[0] and
		// landed in the `last_login` winner.
		(UserService.listUsersByIdpId as any).mockResolvedValue([
			{ id: "u1", org_id: "org-u1", is_active: true } as any,
			{ id: "u2", org_id: "org-u2", is_active: true } as any,
		]);
		const result = await invokeBind({
			selection: { sub: DIR_SUB, user_id: "u-removed" },
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.code).toBe("SOCIAL_SELECTION_INVALID");
			expect(result.status).toBe(401);
		}
		expect((UserService.resolveActiveMembershipByIdpId as any)).not.toHaveBeenCalled();
	});

	test("bind uses the pinned membership and does not fall through to last_login", async () => {
		(UserService.listUsersByIdpId as any).mockResolvedValue([
			{ id: "u1", org_id: "org-u1", is_active: true } as any,
			{ id: "u2", org_id: "org-u2", is_active: true } as any,
		]);
		const touched: string[] = [];
		(UserService.touchLastLogin as any).mockImplementation(async (id: string) => {
			touched.push(id);
		});

		const tabA = await invokeBind({ selection: { sub: DIR_SUB, user_id: "u1" } });
		const tabB = await invokeBind({ selection: { sub: DIR_SUB, user_id: "u2" } });
		expect(tabA.ok).toBe(true);
		expect(tabB.ok).toBe(true);
		expect(touched).toEqual(["u1", "u2"]);
		// resolveActiveMembershipByIdpId falls through to users[0] when the
		// requested id is missing. A presented selection must not call it.
		expect(UserService.resolveActiveMembershipByIdpId as any).not.toHaveBeenCalled();
	});

	test("state binding round-trips through the helper", async () => {
		// Cover the pinSelectionToState/consumeStateSelection contract: write
		// once, read once, and the second consume is null (atomic GETDEL).
		await socialSelectionModule.pinSelectionToState("state-xyz", {
			sub: DIR_SUB,
			user_id: "u2",
		});
		const first = await socialSelectionModule.consumeStateSelection("state-xyz");
		expect(first).toEqual({ sub: DIR_SUB, user_id: "u2" });
		const second = await socialSelectionModule.consumeStateSelection("state-xyz");
		expect(second).toBeNull();
	});
});

describe("social pin handoff", () => {
	const PIN_ID = /^[A-Za-z0-9_-]{43}$/;

	function stateFromLogin(body: { loginUrl?: string }): string {
		const loginUrl = body.loginUrl ?? "";
		const state = new URL(loginUrl).searchParams.get("state");
		if (!state) {
			throw new Error(`login response did not include a state: ${loginUrl}`);
		}
		return state;
	}

	async function selectPin(userId: string): Promise<{ pin: string; setCookie: string }> {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		const response = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: userId },
		});
		expect(response.status).toBe(200);
		const body = await response.json();
		expect(body.pin).toMatch(PIN_ID);
		const setCookie = response.headers.get("set-cookie") ?? "";
		expect(setCookie).not.toContain("envsync_social_pin");
		return { pin: body.pin as string, setCookie };
	}

	beforeEach(() => {
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			membership("u1", "Alpha"),
			membership("u2", "Beta"),
		]);
		(UserService.touchLastLogin as any).mockResolvedValue(undefined);
	});

	test("two tabs choosing different orgs do not overwrite each other", async () => {
		const tabA = await selectPin("u1");
		const tabB = await selectPin("u2");
		expect(tabA.pin).not.toBe(tabB.pin);

		// Each request also carries the other tab's pin in the retired cookie,
		// which is what a shared browser jar used to do. The query pin is the
		// handoff, so the cookie must not win.
		const loginA = await testRequest("/api/access/web", {
			query: { social_pin: tabA.pin },
			headers: { Cookie: `envsync_social_pin=${tabB.pin}` },
		});
		expect(loginA.status).toBe(201);
		const bodyA = await loginA.json();
		const stateA = stateFromLogin(bodyA);
		expect(bodyA.loginUrl).not.toContain(tabA.pin);
		expect(bodyA.loginUrl).not.toContain(tabB.pin);
		expect(socialSelectionModule.oauthStateRequiresSelection(stateA)).toBe(true);
		expect(loginA.headers.get("set-cookie") ?? "").toContain(`envsync_login_state=${stateA}`);
		expect(loginA.headers.get("set-cookie") ?? "").not.toContain("envsync_social_pin");

		const loginB = await testRequest("/api/access/web", {
			query: { social_pin: tabB.pin },
			headers: { Cookie: `envsync_social_pin=${tabA.pin}` },
		});
		expect(loginB.status).toBe(201);
		const bodyB = await loginB.json();
		const stateB = stateFromLogin(bodyB);
		expect(stateB).not.toBe(stateA);
		expect(socialSelectionModule.oauthStateRequiresSelection(stateB)).toBe(true);

		const claimsA = await socialSelectionModule.consumeStateSelection(stateA);
		const claimsB = await socialSelectionModule.consumeStateSelection(stateB);
		expect(claimsA).toEqual({ sub: DIR_SUB, user_id: "u1" });
		expect(claimsB).toEqual({ sub: DIR_SUB, user_id: "u2" });

		// Exchange each state with its own login-state cookie. Bind must land
		// on the organization that tab picked, not users[0].
		spyOn(jwtModule, "verifyJWTToken").mockResolvedValue({
			sub: DIR_SUB,
			cnf: { jkt: "stub-jkt" },
		} as any);
		spyOn(dpopModule, "confirmationThumbprint").mockReturnValue("stub-jkt");
		spyOn(sessionDeviceModule.SessionDeviceService, "touch").mockResolvedValue("active" as any);
		spyOn(UserService, "listUsersByIdpId").mockResolvedValue([
			{ id: "u1", org_id: "org-u1", is_active: true } as any,
			{ id: "u2", org_id: "org-u2", is_active: true } as any,
		]);
		const resolve = spyOn(UserService, "resolveActiveMembershipByIdpId").mockImplementation(
			async () => {
				throw new Error("last_login fallback must not run for a presented pin");
			},
		);
		const touched: string[] = [];
		(UserService.touchLastLogin as any).mockImplementation(async (id: string) => {
			touched.push(id);
		});

		try {
			const app = new Hono();
			app.post("/bind", async (c) => {
				const selection = (await c.req.json()) as { sub: string; user_id: string };
				const result = await bindBrowserSession(
					c,
					{ access_token: "stub-access-token", expires_in: 900 } as any,
					"stub-jkt",
					"Browser",
					{ selection },
				);
				return c.json(result, 200);
			});
			const boundA = await app.request("/bind", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(claimsA),
			});
			const boundB = await app.request("/bind", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(claimsB),
			});
			expect(boundA.status).toBe(200);
			expect(boundB.status).toBe(200);
			expect(boundA.headers.get("set-cookie") ?? "").toContain("envsync_active_membership=u1");
			expect(boundB.headers.get("set-cookie") ?? "").toContain("envsync_active_membership=u2");
			expect(touched).toEqual(["u1", "u2"]);
			expect(resolve).not.toHaveBeenCalled();
		} finally {
			(jwtModule.verifyJWTToken as any).mockRestore?.();
			(dpopModule.confirmationThumbprint as any).mockRestore?.();
			(sessionDeviceModule.SessionDeviceService.touch as any).mockRestore?.();
			(UserService.listUsersByIdpId as any).mockRestore?.();
			resolve.mockRestore();
		}
	});

	test("a missing, expired, or already-consumed pin does not start an unselected authorize hop", async () => {
		const resolve = spyOn(UserService, "resolveActiveMembershipByIdpId").mockImplementation(
			async () => {
				throw new Error("last_login fallback must not run when the pin is gone");
			},
		);
		try {
			const fresh = await selectPin("u1");
			await socialSelectionModule.consumeSocialSelectionPin(fresh.pin);
			const expired = await testRequest("/api/access/web", {
				query: { social_pin: fresh.pin },
			});
			expect(expired.status).toBe(401);
			const expiredBody = await expired.json();
			expect(expiredBody.code).toBe("SOCIAL_PIN_INVALID");
			expect(expiredBody.loginUrl).toBeUndefined();
			expect(expired.headers.get("set-cookie") ?? "").not.toContain("envsync_login_state");

			const unknown = await testRequest("/api/access/web", {
				query: { social_pin: "a".repeat(43) },
			});
			expect(unknown.status).toBe(401);
			expect((await unknown.json()).code).toBe("SOCIAL_PIN_INVALID");
			expect(unknown.headers.get("set-cookie") ?? "").not.toContain("envsync_login_state");

			const garbage = await testRequest("/api/access/web", {
				query: { social_pin: "not-a-pin" },
			});
			expect(garbage.status).toBe(401);
			expect((await garbage.json()).code).toBe("SOCIAL_PIN_INVALID");

			const selected = await selectPin("u2");
			const first = await testRequest("/api/access/web", {
				query: { social_pin: selected.pin },
			});
			expect(first.status).toBe(201);
			const firstBody = await first.json();
			const state = stateFromLogin(firstBody);
			expect(await socialSelectionModule.consumeStateSelection(state)).toEqual({
				sub: DIR_SUB,
				user_id: "u2",
			});

			const replay = await testRequest("/api/access/web", {
				query: { social_pin: selected.pin },
			});
			expect(replay.status).toBe(401);
			const replayBody = await replay.json();
			expect(replayBody.code).toBe("SOCIAL_PIN_INVALID");
			expect(replayBody.loginUrl).toBeUndefined();
			expect(replay.headers.get("set-cookie") ?? "").not.toContain("envsync_login_state");
			expect(resolve).not.toHaveBeenCalled();
			expect(UserService.touchLastLogin as any).not.toHaveBeenCalled();
		} finally {
			resolve.mockRestore();
		}
	});

	test("a chooser state whose selection row is already gone does not open last_login", async () => {
		const selected = await selectPin("u2");
		const login = await testRequest("/api/access/web", {
			query: { social_pin: selected.pin },
		});
		expect(login.status).toBe(201);
		const state = stateFromLogin(await login.json());
		expect(await socialSelectionModule.consumeStateSelection(state)).toEqual({
			sub: DIR_SUB,
			user_id: "u2",
		});

		const resolve = spyOn(UserService, "resolveActiveMembershipByIdpId").mockImplementation(
			async () => ({ id: "u1", org_id: "org-u1" }) as any,
		);
		const exchange = spyOn(identityModule, "exchangeAuthorizationCode").mockImplementation(
			async () => {
				throw new Error("authorization code must not be exchanged without a selection");
			},
		);
		try {
			const response = await testRequest("/api/access/web/exchange", {
				method: "POST",
				headers: { Cookie: `envsync_login_state=${state}` },
				body: { code: "still-valid-code", state },
			});
			expect(response.status).toBe(401);
			const body = await response.json();
			expect(body.code).toBe("SOCIAL_SELECTION_INVALID");
			expect(body.loginUrl).toBeUndefined();
			expect(response.headers.get("set-cookie") ?? "").toContain("envsync_login_state=");
			expect(resolve).not.toHaveBeenCalled();
			expect(exchange).not.toHaveBeenCalled();
			expect(UserService.touchLastLogin as any).not.toHaveBeenCalled();
		} finally {
			resolve.mockRestore();
			exchange.mockRestore();
		}
	});

	test("sign-in without a pin still mints an unselected authorize hop", async () => {
		const response = await testRequest("/api/access/web");
		expect(response.status).toBe(201);
		const state = stateFromLogin(await response.json());
		expect(socialSelectionModule.oauthStateRequiresSelection(state)).toBe(false);
		expect(await socialSelectionModule.consumeStateSelection(state)).toBeNull();
	});
});
