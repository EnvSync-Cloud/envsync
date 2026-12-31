import { beforeEach, describe, expect, test } from "bun:test";

import { getDB, seedOrg, seedUser, type SeedOrgResult } from "../helpers/db";
import { setupUserOrgTuples } from "../helpers/fga";
import { testRequest } from "../helpers/request";

let seed: SeedOrgResult;

beforeEach(async () => {
	seed = await seedOrg();
	setupUserOrgTuples(seed.masterUser.id, seed.org.id, { is_master: true, is_admin: true, can_view: true });
});

const call = (method: string, path: string, body?: unknown) =>
	testRequest(path, { method, token: seed.masterUser.token, body });

async function refused(res: Awaited<ReturnType<typeof call>>, code: string) {
	const body = await res.json<{ code?: string }>();
	expect({ status: res.status, code: body.code }).toEqual({ status: 409, code });
}

async function createRole(is_admin: boolean) {
	const res = await call("POST", "/api/role", {
		name: `Role ${crypto.randomUUID().slice(0, 8)}`,
		can_edit: true,
		can_view: true,
		have_api_access: false,
		have_billing_options: false,
		have_webhook_access: false,
		have_gpg_access: false,
		have_cert_access: false,
		have_audit_access: false,
		is_admin,
		color: "#111111",
	});
	expect(res.status).toBe(201);
	return (await res.json<{ id: string }>()).id;
}

async function createTeam(role_id: string, ...members: string[]) {
	const res = await call("POST", "/api/team", { name: "Admins", description: "", color: "#111111" });
	expect(res.status).toBe(201);
	const { id } = await res.json<{ id: string }>();
	for (const user_id of members) {
		expect((await call("POST", `/api/team/${id}/members`, { user_id })).status).toBe(201);
	}
	expect((await call("POST", `/api/team/${id}/assign-role`, { role_id })).status).toBe(200);
	return id;
}

/** Take the master role away behind the API, so that `keeper` is all that is left. */
async function demoteMaster() {
	const db = await getDB();
	await db
		.updateTable("users")
		.set({ role_id: seed.roles.viewer.id })
		.where("id", "=", seed.masterUser.id)
		.execute();
}

const userRow = async (id: string) =>
	(await getDB()).selectFrom("users").select(["id", "role_id"]).where("id", "=", id).executeTakeFirst();
const roleRow = async (id: string) =>
	(await getDB()).selectFrom("org_role").select(["id", "is_admin"]).where("id", "=", id).executeTakeFirst();
const teamRow = async (id: string) =>
	(await getDB()).selectFrom("teams").select(["id", "role_id"]).where("id", "=", id).executeTakeFirst();

describe("deleting a role", () => {
	test("is refused while a person holds it", async () => {
		const role = await createRole(false);
		const holder = await seedUser(seed.org.id, role);

		await refused(await call("DELETE", `/api/role/${role}`), "ROLE_IN_USE");
		expect(await userRow(holder.id)).toBeDefined();
		expect(await roleRow(role)).toBeDefined();

		expect((await call("PATCH", `/api/user/role/${holder.id}`, { role_id: seed.roles.viewer.id })).status).toBe(200);
		expect((await call("DELETE", `/api/role/${role}`)).status).toBe(200);
		expect(await userRow(holder.id)).toBeDefined();
	});

	test("is refused while a team holds it", async () => {
		const role = await createRole(false);
		const team = await createTeam(role);

		await refused(await call("DELETE", `/api/role/${role}`), "ROLE_IN_USE");
		expect((await teamRow(team))?.role_id).toBe(role);
	});
});

describe("the last admin", () => {
	test("cannot be given a role without admin", async () => {
		await refused(
			await call("PATCH", `/api/user/role/${seed.masterUser.id}`, { role_id: seed.roles.viewer.id }),
			"LAST_ORG_ADMIN_REQUIRED",
		);
		expect((await userRow(seed.masterUser.id))?.role_id).toBe(seed.roles.master.id);

		await seedUser(seed.org.id, await createRole(true));
		const res = await call("PATCH", `/api/user/role/${seed.masterUser.id}`, { role_id: seed.roles.viewer.id });
		expect(res.status).toBe(200);
	});

	test("cannot lose admin through an edit of their role", async () => {
		const role = await createRole(true);
		await seedUser(seed.org.id, role);
		await demoteMaster();

		await refused(await call("PATCH", `/api/role/${role}`, { is_admin: false }), "LAST_ORG_ADMIN_REQUIRED");
		expect((await roleRow(role))?.is_admin).toBe(true);
		expect((await call("PATCH", `/api/role/${role}`, { name: "Renamed" })).status).toBe(200);
	});

	test("cannot lose admin through their team", async () => {
		const role = await createRole(true);
		const member = await seedUser(seed.org.id, seed.roles.viewer.id);
		const team = await createTeam(role, member.id);
		await demoteMaster();

		await refused(await call("PATCH", `/api/role/${role}`, { is_admin: false }), "LAST_ORG_ADMIN_REQUIRED");
		await refused(await call("POST", `/api/team/${team}/unassign-role`), "LAST_ORG_ADMIN_REQUIRED");
		await refused(
			await call("POST", `/api/team/${team}/assign-role`, { role_id: seed.roles.viewer.id }),
			"LAST_ORG_ADMIN_REQUIRED",
		);
		await refused(await call("DELETE", `/api/team/${team}`), "LAST_ORG_ADMIN_REQUIRED");
		await refused(await call("DELETE", `/api/team/${team}/members/${member.id}`), "LAST_ORG_ADMIN_REQUIRED");
		expect((await teamRow(team))?.role_id).toBe(role);
	});

	test("does not count someone whose account is turned off", async () => {
		const inactive = await seedUser(seed.org.id, await createRole(true));
		const db = await getDB();
		await db.updateTable("users").set({ is_active: false }).where("id", "=", inactive.id).execute();

		await refused(
			await call("PATCH", `/api/user/role/${seed.masterUser.id}`, { role_id: seed.roles.viewer.id }),
			"LAST_ORG_ADMIN_REQUIRED",
		);
	});

	test("does not stand in the way while another admin remains", async () => {
		const role = await createRole(true);
		const team = await createTeam(role, (await seedUser(seed.org.id, seed.roles.viewer.id)).id);

		expect((await call("POST", `/api/team/${team}/unassign-role`)).status).toBe(200);
		expect((await call("PATCH", `/api/role/${role}`, { is_admin: false })).status).toBe(200);
		expect((await call("DELETE", `/api/team/${team}`)).status).toBe(200);
	});
});

describe("two changes at the same moment", () => {
	type Other = { admin: string; role: string; team: string };
	const others: [string, "person" | "team", (other: Other) => ReturnType<typeof call>][] = [
		["another role for the other admin", "person", ({ admin }) =>
			call("PATCH", `/api/user/role/${admin}`, { role_id: seed.roles.viewer.id })],
		["deletion of the other admin", "person", ({ admin }) => call("DELETE", `/api/user/${admin}`)],
		["an edit of the other admin's role", "person", ({ role }) =>
			call("PATCH", `/api/role/${role}`, { is_admin: false })],
		["removal from the admin team", "team", ({ admin, team }) =>
			call("DELETE", `/api/team/${team}/members/${admin}`)],
		["another role for the admin team", "team", ({ team }) =>
			call("POST", `/api/team/${team}/assign-role`, { role_id: seed.roles.viewer.id })],
		["no role for the admin team", "team", ({ team }) => call("POST", `/api/team/${team}/unassign-role`)],
		["deletion of the admin team", "team", ({ team }) => call("DELETE", `/api/team/${team}`)],
	];

	test.each(others)("cannot take both admins away: %s", async (_name, through, change) => {
		const role = await createRole(true);
		const admin = (await seedUser(seed.org.id, through === "person" ? role : seed.roles.viewer.id)).id;
		const team = through === "team" ? await createTeam(role, admin) : "";
		const db = await getDB();

		// Holding the rows lets both requests read them but keeps either from writing, so that without
		// a lock around the check, both pass it.
		const pending = await db.transaction().execute(async trx => {
			await trx.selectFrom("users").select("id").where("org_id", "=", seed.org.id).forShare().execute();
			await trx.selectFrom("org_role").select("id").where("org_id", "=", seed.org.id).forShare().execute();
			await trx.selectFrom("teams").select("id").where("org_id", "=", seed.org.id).forShare().execute();
			await trx.selectFrom("team_members").select("id").where("user_id", "=", admin).forShare().execute();
			const both = [
				call("PATCH", `/api/user/role/${seed.masterUser.id}`, { role_id: seed.roles.viewer.id }),
				change({ admin, role, team }),
			];
			await Bun.sleep(400);
			return { both };
		});
		const answers = await Promise.all(pending.both);

		expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
		await refused(answers.find(({ status }) => status === 409)!, "LAST_ORG_ADMIN_REQUIRED");
	});
});
