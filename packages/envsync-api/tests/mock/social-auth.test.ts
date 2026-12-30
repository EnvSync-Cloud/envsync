import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import * as atriumSocial from "@/helpers/atrium-social";
import * as userServiceModule from "@/services/user.service";
import { UserService } from "@/services/user.service";
import * as orgProvisioningModule from "@/services/organization-provisioning.service";
import {
	issueSocialContinueToken,
	readSocialContinueToken,
} from "@/helpers/social-continue";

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

	test("refuses to pin a membership the subject does not own", async () => {
		const token = issueSocialContinueToken({ auth_service_id: DIR_SUB, email: EMAIL });
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([membership("u1")]);
		const response = await testRequest("/api/auth/social/select", {
			method: "POST",
			body: { continue_token: token, user_id: "u-other" },
		});
		expect(response.status).toBe(403);
		expect((UserService.touchLastLogin as any)).not.toHaveBeenCalled();
	});

	test("binds the choice to a per-browser cookie and does not touch last_login", async () => {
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
		expect(body).toEqual({ ready: true });
		// The old implementation shared `last_login` across tabs; the fix moves
		// the choice to a per-browser cookie read by bindBrowserSession.
		expect(touch).not.toHaveBeenCalled();
		const setCookie = response.headers.get("set-cookie") ?? "";
		expect(setCookie).toContain("envsync_social_selection=u2");
		expect(setCookie.toLowerCase()).toContain("httponly");
	});

	test("a continue token is single-use across select/select retries", async () => {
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
});
