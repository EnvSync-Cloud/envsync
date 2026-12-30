import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import * as jwt from "@/helpers/jwt";
import * as userServiceModule from "@/services/user.service";
import { UserService } from "@/services/user.service";

import { testRequest } from "../helpers/request";

const DIR_SUB = "atrium-test-sub-123";
const FAKE_TOKEN = "fake.jwt.token";

function stubJwt() {
	return spyOn(jwt, "verifyJWTToken").mockResolvedValue({ sub: DIR_SUB } as any);
}

beforeEach(() => {
	spyOn(userServiceModule.UserService, "listMembershipSummariesByIdpId");
});

afterEach(() => {
	(UserService.listMembershipSummariesByIdpId as unknown as { mockRestore?: () => void }).mockRestore?.();
});

describe("GET /api/auth/tenants", () => {
	test("returns 401 when no token is presented", async () => {
		const response = await testRequest("/api/auth/tenants");
		expect(response.status).toBe(401);
		const body = await response.json();
		expect(body.code).toBe("AUTH_MISSING");
	});

	test("returns 401 when the token signature cannot be verified", async () => {
		const verify = spyOn(jwt, "verifyJWTToken").mockRejectedValue(new Error("bad sig"));
		try {
			const response = await testRequest("/api/auth/tenants", { token: FAKE_TOKEN });
			expect(response.status).toBe(401);
			const body = await response.json();
			expect(body.code).toBe("AUTH_INVALID");
		} finally {
			verify.mockRestore();
		}
	});

	test("zero memberships returns 200 with an empty list and no org insert", async () => {
		const verify = stubJwt();
		const listSpy = (UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([]);
		try {
			const response = await testRequest("/api/auth/tenants", { token: FAKE_TOKEN });
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.items).toEqual([]);
			expect(body.auto_select).toBe(false);
			expect(body.next_cursor).toBeNull();
			expect(listSpy).toHaveBeenCalledWith(DIR_SUB, "");
		} finally {
			verify.mockRestore();
		}
	});

	test("one membership returns auto_select true", async () => {
		const verify = stubJwt();
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue([
			{
				user_id: "u1",
				org_id: "org-a",
				org_name: "Alpha",
				org_slug: "alpha",
				role_id: "role-1",
				role_name: "Admin",
				is_admin: true,
				is_master: false,
				is_active: true,
				is_current: false,
			},
		]);
		try {
			const response = await testRequest("/api/auth/tenants", { token: FAKE_TOKEN });
			expect(response.status).toBe(200);
			const body = await response.json();
			expect(body.items).toHaveLength(1);
			expect(body.auto_select).toBe(true);
			expect(body.next_cursor).toBeNull();
		} finally {
			verify.mockRestore();
		}
	});

	test("more than the page size paginates via cursor and caps limit at 50", async () => {
		const verify = stubJwt();
		const many = Array.from({ length: 60 }, (_, i) => ({
			user_id: `u${i}`,
			org_id: `o${i}`,
			org_name: `Org ${i}`,
			org_slug: `o-${i}`,
			role_id: "role-1",
			role_name: "Member",
			is_admin: false,
			is_master: false,
			is_active: true,
			is_current: false,
		}));
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue(many);
		try {
			const page1 = await testRequest("/api/auth/tenants?limit=100", { token: FAKE_TOKEN });
			expect(page1.status).toBe(200);
			const body1 = await page1.json();
			expect(body1.items).toHaveLength(50); // capped at TENANT_PAGE_MAX
			expect(body1.auto_select).toBe(false);
			expect(body1.next_cursor).toBe("u49");

			const page2 = await testRequest(
				`/api/auth/tenants?cursor=${body1.next_cursor}&limit=50`,
				{ token: FAKE_TOKEN },
			);
			const body2 = await page2.json();
			expect(body2.items).toHaveLength(10);
			expect(body2.items[0].user_id).toBe("u50");
			expect(body2.next_cursor).toBeNull();
		} finally {
			verify.mockRestore();
		}
	});

	test("default page size is 20", async () => {
		const verify = stubJwt();
		const many = Array.from({ length: 25 }, (_, i) => ({
			user_id: `u${i}`,
			org_id: `o${i}`,
			org_name: `Org ${i}`,
			org_slug: `o-${i}`,
			role_id: "role-1",
			role_name: "Member",
			is_admin: false,
			is_master: false,
			is_active: true,
			is_current: false,
		}));
		(UserService.listMembershipSummariesByIdpId as any).mockResolvedValue(many);
		try {
			const page1 = await testRequest("/api/auth/tenants", { token: FAKE_TOKEN });
			const body1 = await page1.json();
			expect(body1.items).toHaveLength(20);
			expect(body1.next_cursor).toBe("u19");
		} finally {
			verify.mockRestore();
		}
	});
});
