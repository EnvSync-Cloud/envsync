import { describe, expect, test } from "bun:test";

import { testRequest } from "../helpers/request";
import { seedOrg } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";

describe("GET /api/access/web/callback", () => {
	test("leftover callback route is gone", async () => {
		const seed = await seedOrg();
		setupUserOrgTuples(seed.masterUser.id, seed.org.id, {
			is_master: true,
			can_view: true,
		});
		const res = await testRequest("/api/access/web/callback", {
			token: seed.masterUser.token,
			query: { code: "unused" },
		});
		expect(res.status).toBe(404);
		const body = await res.json().catch(() => ({}));
		expect(JSON.stringify(body)).not.toContain("WEB_CALLBACK_MOVED");
	});
});
