import { beforeAll, describe, expect, test } from "bun:test";

import { testRequest } from "../helpers/request";
import { seedOrg, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { OrgService } from "@/services/org.service";

let seed: SeedOrgResult;

beforeAll(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
		is_master: true,
		is_admin: true,
		can_view: true,
		can_edit: true,
		have_api_access: true,
		have_billing_options: true,
		have_webhook_access: true,
	});
});

describe("GET /api/org", () => {
	test("returns current org details", async () => {
		const res = await testRequest("/api/org", {
			token: seed.masterUser.token,
		});
		expect(res.status).toBe(200);

		const body = await res.json<{ id: string; name: string; slug: string }>();
		expect(body.id).toBe(seed.org.id);
		expect(body.name).toBe(seed.org.name);
		expect(body.slug).toBe(seed.org.slug);
	});
});

describe("PATCH /api/org", () => {
	test("master can update org name", async () => {
		const res = await testRequest("/api/org", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { name: "Updated Org Name" },
		});
		expect(res.status).toBe(200);
	});

	test("master can clear optional org fields with null and update contact email", async () => {
		const res = await testRequest("/api/org", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: {
				website: null,
				logo_url: null,
				contact_email: "contact@envsync.local",
			},
		});
		expect(res.status).toBe(200);

		const org = await OrgService.getOrg(seed.org.id);
		expect(org.website).toBeNull();
		expect(org.logo_url).toBeNull();
		expect(org.metadata).toMatchObject({ contact_email: "contact@envsync.local" });
	});

	test("master can set CLI device approval independently of ENFORCE_BETA_DEVICE", async () => {
		const res = await testRequest("/api/org", {
			method: "PATCH",
			token: seed.masterUser.token,
			body: { cli_devices_require_approval: true },
		});
		expect(res.status).toBe(200);

		const org = await OrgService.getOrg(seed.org.id);
		expect(org.metadata).toMatchObject({ cli_devices_require_approval: true });
	});

	test("non-master gets 403", async () => {
		// Create a non-master user
		const { seedUser } = await import("../helpers/db");
		const viewer = await seedUser(seed.org.id, seed.roles.viewer.id);
		setupUserOrgTuples(viewer.id, seed.org.id, {
			can_view: true,
		});

		const res = await testRequest("/api/org", {
			method: "PATCH",
			token: viewer.token,
			body: { name: "Should Fail" },
		});
		expect(res.status).toBe(403);
	});
});

describe("reserved slugs", () => {
	test("an organization can't take the name of a dashboard page", async () => {
		for (const slug of ["projects", "Login", "_serverFn"]) {
			const res = await testRequest("/api/org", {
				method: "PATCH",
				token: seed.masterUser.token,
				body: { slug },
			});
			expect(res.status).toBe(422);
			expect((await res.json<{ code: string }>()).code).toBe("ORG_SLUG_RESERVED");
		}
		expect((await OrgService.getOrg(seed.org.id)).slug).toBe(seed.org.slug);
		await expect(OrgService.createOrg({ name: "Projects", slug: "projects" })).rejects.toThrow("uses this slug");
	});

	test("one that already has such a slug can still change its other details", async () => {
		const { DB } = await import("@/libs/db");
		const db = await DB.getInstance();
		const other = await seedOrg();
		setupUserOrgTuples(other.masterUser.id, other.org.id, { is_master: true, is_admin: true, can_view: true });
		await db.updateTable("orgs").set({ slug: `_${other.org.slug}` }).where("id", "=", other.org.id).execute();
		const res = await testRequest("/api/org", {
			method: "PATCH",
			token: other.masterUser.token,
			body: { name: "Support Desk" },
		});
		expect(res.status).toBe(200);
	});

	test("check-slug calls them unavailable", async () => {
		const res = await testRequest("/api/org/check-slug", {
			token: seed.masterUser.token,
			query: { slug: "settings" },
		});
		expect((await res.json<{ exists: boolean }>()).exists).toBe(true);
	});
});

describe("GET /api/org/check-slug", () => {
	test("returns availability for existing slug", async () => {
		const res = await testRequest("/api/org/check-slug", {
			token: seed.masterUser.token,
			query: { slug: seed.org.slug },
		});
		expect(res.status).toBe(200);
	});

	test("returns availability for new slug", async () => {
		const res = await testRequest("/api/org/check-slug", {
			token: seed.masterUser.token,
			query: { slug: "totally-new-unique-slug-12345" },
		});
		expect(res.status).toBe(200);
	});
});
