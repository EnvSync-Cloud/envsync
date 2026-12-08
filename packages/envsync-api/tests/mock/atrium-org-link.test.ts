import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { resetAtriumManagementTokenForTests } from "@/helpers/atrium-management";
import {
	atriumSlugForEnvSyncOrg,
	ensureAtriumMemberForTenant,
	ensureAtriumOrgForTenant,
	LEGACY_ATRIUM_MEMBER_REMOVE_ERROR,
	LEGACY_ATRIUM_ORG_DELETE_ERROR,
	listSelectableAtriumOrgs,
	recordAtriumMemberRemoval,
	resolveLinkedEnvSyncOrgId,
	retireAtriumOrgForTenant,
	retryAtriumOrgLinks,
	setAtriumOrgSyncPausedForTests,
	STORED_ATRIUM_ORG_MISSING,
} from "@/services/atrium-org-link.service";
import { OrgService } from "@/services/org.service";
import { UserService } from "@/services/user.service";
import { config } from "@/utils/env";

import { getDB, seedOrg, seedUser } from "../helpers/db";

type StoredOrg = { id: string; name: string; slug: string };
type StoredMember = { user_id: string; role: string };

const originalFetch = globalThis.fetch.bind(globalThis);

const orgsById = new Map<string, StoredOrg>();
const slugToId = new Map<string, string>();
const membersByOrg = new Map<string, StoredMember[]>();
const orgPosts: Array<{ name?: string; slug?: string }> = [];
const orgPatches: Array<{ name?: string; slug?: string }> = [];
const memberPosts: Array<{ user_id?: string; role?: string }> = [];
const memberPatches: Array<{ user_id?: string; role?: string }> = [];
const orgDeletePaths: string[] = [];
const memberDeletePaths: string[] = [];

let failOrgPostsRemaining = 0;
let orgPostDescription = "";
let orgPostStatus = 500;
let failPatchesRemaining = 0;
let failDeleteOrgRemaining = 0;
const failDeleteMemberIds = new Set<string>();
let deleteOrgStatus = 404;
let deleteMemberStatus = 404;
let tokenStatus = 200;
let forceNextCreateId: string | null = null;
let postOrgCount = 0;
let postMemberCount = 0;
let deleteMemberCount = 0;

function resetAtrium() {
	orgsById.clear();
	slugToId.clear();
	membersByOrg.clear();
	orgPosts.length = 0;
	orgPatches.length = 0;
	memberPosts.length = 0;
	memberPatches.length = 0;
	orgDeletePaths.length = 0;
	memberDeletePaths.length = 0;
	failOrgPostsRemaining = 0;
	orgPostDescription = "";
	orgPostStatus = 500;
	failPatchesRemaining = 0;
	failDeleteOrgRemaining = 0;
	failDeleteMemberIds.clear();
	deleteOrgStatus = 404;
	deleteMemberStatus = 404;
	tokenStatus = 200;
	forceNextCreateId = null;
	postOrgCount = 0;
	postMemberCount = 0;
	deleteMemberCount = 0;
}

function tag() {
	return randomUUID().slice(0, 8);
}

function errorCode(error: unknown): string {
	if (!error || typeof error !== "object") return "";
	const record = error as { code?: unknown; cause?: { code?: unknown } };
	if (typeof record.code === "string") return record.code;
	if (record.cause && typeof record.cause.code === "string") return record.cause.code;
	return "";
}

function requestUrl(input: RequestInfo | URL): string {
	if (typeof input === "string") return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

function blockedAtriumUrl(url: string): boolean {
	const base = config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
	if (base && url.startsWith(base)) return true;
	try {
		const parsed = new URL(url);
		return (
			(parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") && parsed.port === "8080"
		);
	} catch {
		return false;
	}
}

function rememberOrg(org: StoredOrg) {
	orgsById.set(org.id, org);
	slugToId.set(org.slug, org.id);
	if (!membersByOrg.has(org.id)) membersByOrg.set(org.id, []);
}

function jsonBody(init?: RequestInit): Record<string, unknown> {
	if (typeof init?.body !== "string") return {};
	return JSON.parse(init.body) as Record<string, unknown>;
}

function findOrg(idOrSlug: string): StoredOrg | null {
	return orgsById.get(idOrSlug) ?? orgsById.get(slugToId.get(idOrSlug) ?? "") ?? null;
}

function atriumResponse(url: string, init?: RequestInit): Response {
	const path = new URL(url).pathname;
	const method = (init?.method ?? "GET").toUpperCase();
	if (path === "/oauth/token") {
		if (tokenStatus !== 200)
			return new Response("secret=fixture-not-a-secret", { status: tokenStatus });
		return Response.json({ access_token: "fixture-token", expires_in: 3600 });
	}
	const parts = path
		.split("/")
		.filter(Boolean)
		.map(part => decodeURIComponent(part));
	if (parts[0] !== "api" || parts[1] !== "orgs") {
		return Response.json({ error: "not_found" }, { status: 404 });
	}
	if (parts.length === 2 && method === "POST") {
		postOrgCount += 1;
		const body = jsonBody(init);
		orgPosts.push({
			name: typeof body.name === "string" ? body.name : undefined,
			slug: typeof body.slug === "string" ? body.slug : undefined,
		});
		if (failOrgPostsRemaining > 0) {
			failOrgPostsRemaining -= 1;
			return Response.json(
				{
					error: "server_error",
					...(orgPostDescription ? { error_description: orgPostDescription } : {}),
				},
				{ status: orgPostStatus },
			);
		}
		if (forceNextCreateId) {
			const existing = orgsById.get(forceNextCreateId);
			forceNextCreateId = null;
			if (existing) return Response.json(existing, { status: 201 });
		}
		const slug = typeof body.slug === "string" ? body.slug : "";
		if (slugToId.has(slug)) return Response.json({ error: "conflict" }, { status: 409 });
		const created = {
			id: `atr${tag()}`,
			name: typeof body.name === "string" ? body.name : "",
			slug,
		};
		rememberOrg(created);
		return Response.json(created, { status: 201 });
	}
	const org = findOrg(parts[2] ?? "");
	if (parts.length === 3 && method === "GET") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		return Response.json(org);
	}
	if (parts.length === 3 && method === "PATCH") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		if (failPatchesRemaining > 0) {
			failPatchesRemaining -= 1;
			return Response.json(
				{ error: "server_error", error_description: "update failed" },
				{ status: 500 },
			);
		}
		const body = jsonBody(init);
		const patch: { name?: string; slug?: string } = {};
		if (typeof body.name === "string") {
			org.name = body.name;
			patch.name = body.name;
		}
		if (typeof body.slug === "string" && body.slug !== org.slug) {
			slugToId.delete(org.slug);
			org.slug = body.slug;
			slugToId.set(org.slug, org.id);
			patch.slug = body.slug;
		}
		orgPatches.push(patch);
		return Response.json(org);
	}
	if (parts.length === 3 && method === "DELETE") {
		orgDeletePaths.push(parts[2] ?? "");
		if (failDeleteOrgRemaining > 0) {
			failDeleteOrgRemaining -= 1;
			return Response.json(
				{ error: "server_error", error_description: "delete failed" },
				{ status: 500 },
			);
		}
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		if (deleteOrgStatus >= 200 && deleteOrgStatus < 300) {
			orgsById.delete(org.id);
			slugToId.delete(org.slug);
			membersByOrg.delete(org.id);
			return new Response(null, { status: deleteOrgStatus });
		}
		return Response.json({ error: "not_found" }, { status: deleteOrgStatus });
	}
	if (parts[3] === "members" && parts.length === 4 && method === "GET") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		const listed = membersByOrg.get(org.id) ?? [];
		return Response.json(listed.map(member => ({ ...member, email: "hidden@example.invalid" })));
	}
	if (parts[3] === "members" && parts.length === 4 && method === "POST") {
		postMemberCount += 1;
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		const body = jsonBody(init);
		const member = {
			user_id: typeof body.user_id === "string" ? body.user_id : "",
			role: typeof body.role === "string" ? body.role : "",
		};
		memberPosts.push(member);
		const listed = membersByOrg.get(org.id) ?? [];
		listed.push(member);
		membersByOrg.set(org.id, listed);
		return Response.json(member, { status: 201 });
	}
	if (parts[3] === "members" && parts.length === 5 && method === "PATCH") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		const body = jsonBody(init);
		const role = typeof body.role === "string" ? body.role : "";
		const listed = membersByOrg.get(org.id) ?? [];
		const member = listed.find(item => item.user_id === parts[4]);
		if (!member) return Response.json({ error: "not_found" }, { status: 404 });
		member.role = role;
		memberPatches.push({ user_id: parts[4], role });
		return Response.json({ org_id: org.id, user_id: parts[4], role });
	}
	if (parts[3] === "members" && parts.length === 5 && method === "DELETE") {
		deleteMemberCount += 1;
		memberDeletePaths.push(parts[4] ?? "");
		if (failDeleteMemberIds.has(parts[4] ?? "")) {
			failDeleteMemberIds.delete(parts[4] ?? "");
			return Response.json(
				{ error: "server_error", error_description: "member delete failed" },
				{ status: 500 },
			);
		}
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		if (deleteMemberStatus >= 200 && deleteMemberStatus < 300) {
			const listed = membersByOrg.get(org.id) ?? [];
			membersByOrg.set(
				org.id,
				listed.filter(member => member.user_id !== parts[4]),
			);
			return new Response(null, { status: deleteMemberStatus });
		}
		return Response.json({ error: "not_found" }, { status: deleteMemberStatus });
	}
	return Response.json({ error: "not_found" }, { status: 404 });
}

async function linkRow(orgId: string) {
	const db = await getDB();
	return db
		.selectFrom("atrium_org_link")
		.selectAll()
		.where("org_id", "=", orgId)
		.executeTakeFirst();
}

async function memberRow(orgId: string, authServiceId: string) {
	const db = await getDB();
	return db
		.selectFrom("atrium_org_member_link")
		.selectAll()
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.executeTakeFirst();
}

async function insertLink(orgId: string, atriumOrgId: string | null, status: "linked" | "pending") {
	const db = await getDB();
	const now = new Date();
	await db
		.insertInto("atrium_org_link")
		.values({
			org_id: orgId,
			atrium_org_id: atriumOrgId,
			status,
			attempt_count: 0,
			last_error: null,
			last_attempt_at: null,
			next_attempt_at: null,
			pushed_name: null,
			pushed_slug: null,
			created_at: now,
			updated_at: now,
		})
		.execute();
}

describe.serial("atrium org link", () => {
	beforeEach(() => {
		resetAtrium();
		resetAtriumManagementTokenForTests();
		setAtriumOrgSyncPausedForTests(false);
		globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = requestUrl(input);
			if (blockedAtriumUrl(url)) return atriumResponse(url, init);
			return originalFetch(input, init);
		}) as typeof fetch;
	});

	afterEach(() => {
		setAtriumOrgSyncPausedForTests(true);
		globalThis.fetch = originalFetch;
		resetAtriumManagementTokenForTests();
	});

	test("creates one Atrium org and a second call reuses it", async () => {
		const slug = `north-${tag()}`;
		const id = await OrgService.createOrg({ name: "North Team", slug });
		const created = await linkRow(id);
		expect(created?.status).toBe("linked");
		expect(created?.atrium_org_id).toBeTruthy();
		expect(postOrgCount).toBe(1);
		expect(orgPosts[0]?.slug).toBe(atriumSlugForEnvSyncOrg(id));
		expect(orgPosts[0]?.name).toBe("North Team");
		expect(orgPatches[0]?.slug).toBe(slug);

		const again = await ensureAtriumOrgForTenant(id);
		const createdId = created?.atrium_org_id ?? null;
		expect(again.status).toBe("linked");
		expect(again.atriumOrgId).toBe(createdId);
		expect(postOrgCount).toBe(1);
		expect(orgsById.size).toBe(1);
	});

	test("adopts an Atrium org that already uses the stable slug", async () => {
		setAtriumOrgSyncPausedForTests(true);
		const slug = `adopt-${tag()}`;
		const id = await OrgService.createOrg({ name: "Adopted Team", slug });
		expect(await linkRow(id)).toBeUndefined();
		setAtriumOrgSyncPausedForTests(false);
		const atriumId = `atr${tag()}`;
		rememberOrg({ id: atriumId, name: "Stale Name", slug: atriumSlugForEnvSyncOrg(id) });

		const adopted = await ensureAtriumOrgForTenant(id);
		expect(postOrgCount).toBe(0);
		expect(adopted).toEqual({ orgId: id, atriumOrgId: atriumId, status: "linked" });
		expect(orgsById.get(atriumId)?.name).toBe("Adopted Team");
		expect(orgsById.get(atriumId)?.slug).toBe(slug);
	});

	test("an Atrium failure leaves the tenant and retries onto one org", async () => {
		failOrgPostsRemaining = 1;
		const id = await OrgService.createOrg({ name: "Retry Team", slug: `retry-${tag()}` });
		const db = await getDB();
		expect(
			await db.selectFrom("orgs").select("id").where("id", "=", id).executeTakeFirst(),
		).toBeTruthy();
		const failed = await linkRow(id);
		expect(failed?.status).toBe("failed");
		expect(failed?.atrium_org_id).toBeNull();
		expect(failed?.attempt_count).toBe(1);
		expect(failed?.next_attempt_at).toBeTruthy();
		expect(postOrgCount).toBe(1);
		expect(orgsById.size).toBe(0);

		const linked = await ensureAtriumOrgForTenant(id);
		expect(linked.status).toBe("linked");
		expect(linked.atriumOrgId).toBeTruthy();
		expect(postOrgCount).toBe(2);
		expect(orgsById.size).toBe(1);
		const row = await linkRow(id);
		expect(row?.attempt_count).toBe(1);
		expect(row?.last_error).toBeNull();
		expect(row?.next_attempt_at).toBeNull();
	});

	test("link uniqueness holds on both sides", async () => {
		const first = randomUUID();
		const second = randomUUID();
		const atriumId = `atr${tag()}`;
		await insertLink(first, atriumId, "linked");
		let duplicateOrg = "";
		try {
			await insertLink(first, `atr${tag()}`, "linked");
		} catch (error) {
			duplicateOrg = errorCode(error);
		}
		expect(duplicateOrg).toBe("23505");
		let duplicateAtrium = "";
		try {
			await insertLink(second, atriumId, "linked");
		} catch (error) {
			duplicateAtrium = errorCode(error);
		}
		expect(duplicateAtrium).toBe("23505");
		await insertLink(second, null, "pending");
		await insertLink(randomUUID(), null, "pending");

		const taken = await OrgService.createOrg({ name: "Taken", slug: `taken-${tag()}` });
		const takenRow = await linkRow(taken);
		expect(takenRow?.atrium_org_id).toBeTruthy();
		const takenName = orgsById.get(takenRow?.atrium_org_id ?? "")?.name;
		forceNextCreateId = takenRow?.atrium_org_id ?? null;
		const other = await OrgService.createOrg({ name: "Other", slug: `other-${tag()}` });
		const otherRow = await linkRow(other);
		expect(otherRow?.status).toBe("failed");
		expect(otherRow?.atrium_org_id).toBeNull();
		expect(otherRow?.last_error).toBe("Atrium organization is already linked to another tenant");
		expect((await linkRow(taken))?.atrium_org_id).toBe(takenRow?.atrium_org_id);
		expect(orgsById.get(takenRow?.atrium_org_id ?? "")?.name).toBe(takenName);
	});

	test("rename propagates and a metadata update does not", async () => {
		const slug = `alpha-${tag()}`;
		const id = await OrgService.createOrg({ name: "Alpha", slug });
		const nextSlug = `beta-${tag()}`;
		await OrgService.updateOrg(id, { name: "Beta Team", slug: nextSlug });
		const row = await linkRow(id);
		expect(row?.status).toBe("linked");
		expect(row?.pushed_name).toBe("Beta Team");
		expect(row?.pushed_slug).toBe(nextSlug);
		expect(orgPatches.at(-1)).toEqual({ name: "Beta Team", slug: nextSlug });

		const patches = orgPatches.length;
		await OrgService.updateOrg(id, { metadata: { notes: "local" } });
		expect(orgPatches.length).toBe(patches);
	});

	test("a profile push failure stays linked and the next call finishes it", async () => {
		failPatchesRemaining = 1;
		const slug = `patch-${tag()}`;
		const id = await OrgService.createOrg({ name: "Patch Team", slug });
		const row = await linkRow(id);
		expect(row?.status).toBe("linked");
		expect(row?.atrium_org_id).toBeTruthy();
		expect(row?.next_attempt_at).toBeTruthy();
		expect(await resolveLinkedEnvSyncOrgId(row?.atrium_org_id ?? "")).toBe(id);

		const done = await ensureAtriumOrgForTenant(id);
		expect(done.status).toBe("linked");
		expect((await linkRow(id))?.pushed_slug).toBe(slug);
		expect((await linkRow(id))?.last_error).toBeNull();
	});

	test("delete uses the stored Atrium id for 204 and 404", async () => {
		const gone = await OrgService.createOrg({ name: "Going Away", slug: `gone-${tag()}` });
		const linked = await linkRow(gone);
		const atriumId = linked?.atrium_org_id ?? "";
		expect(atriumId).not.toBe("");
		const kept = { id: `atr${tag()}`, name: "Kept", slug: orgsById.get(atriumId)?.slug ?? "kept" };
		slugToId.set(kept.slug, kept.id);
		orgsById.set(kept.id, kept);
		deleteOrgStatus = 204;
		await OrgService.deleteOrg(gone);
		const db = await getDB();
		expect(await db.selectFrom("orgs").select("id").where("id", "=", gone).executeTakeFirst()).toBeUndefined();
		expect(orgDeletePaths).toEqual([atriumId]);
		expect((await linkRow(gone))?.status).toBe("deleted");
		expect((await linkRow(gone))?.atrium_org_id).toBe(atriumId);
		expect((await linkRow(gone))?.last_error).toBeNull();
		expect(orgsById.has(atriumId)).toBe(false);
		expect(orgsById.has(kept.id)).toBe(true);
		expect(await resolveLinkedEnvSyncOrgId(atriumId)).toBeNull();

		const missing = await OrgService.createOrg({ name: "Already Gone", slug: `miss-${tag()}` });
		const missingLink = await linkRow(missing);
		const missingId = missingLink?.atrium_org_id ?? "";
		orgsById.delete(missingId);
		deleteOrgStatus = 404;
		const removed = await retireAtriumOrgForTenant(missing);
		expect(removed.status).toBe("deleted");
		expect(removed.atriumOrgId).toBe(missingId);
		expect(orgDeletePaths.at(-1)).toBe(missingId);
		expect((await linkRow(missing))?.last_error).toBeNull();
	});

	test("a tenant row removed outside deleteOrg still retires the link", async () => {
		const id = await OrgService.createOrg({ name: "Compensated", slug: `comp-${tag()}` });
		const atriumId = (await linkRow(id))?.atrium_org_id ?? "";
		const db = await getDB();
		await db.deleteFrom("orgs").where("id", "=", id).execute();
		deleteOrgStatus = 404;
		const retired = await ensureAtriumOrgForTenant(id);
		expect(retired.status).toBe("deleted");
		expect(retired.atriumOrgId).toBe(atriumId);
		expect(orgDeletePaths).toEqual([atriumId]);
	});

	test("member add is idempotent, a role change is patched, and removal finishes", async () => {
		const seed = await seedOrg({ orgName: "Member Org", orgSlug: `members-${tag()}` });
		const authId = `member-${tag()}`;
		const created = await UserService.createMembershipForExistingIdentity({
			email: `member-${tag()}@example.invalid`,
			full_name: "Member User",
			auth_service_id: authId,
			org_id: seed.org.id,
			role_id: seed.roles.viewer.id,
		});
		const added = await memberRow(seed.org.id, authId);
		expect(added?.status).toBe("linked");
		expect(added?.action).toBe("add");
		expect(added?.role).toBe("member");
		expect(added?.last_error).toBeNull();
		expect(JSON.stringify(added ?? null)).not.toContain("example.invalid");
		expect(postMemberCount).toBe(1);
		expect(Object.keys(memberPosts[0] ?? {}).sort()).toEqual(["role", "user_id"]);

		await ensureAtriumMemberForTenant(seed.org.id, authId);
		expect(postMemberCount).toBe(1);
		expect(memberPatches).toEqual([]);

		const db = await getDB();
		await db
			.updateTable("users")
			.set({ role_id: seed.roles.master.id })
			.where("id", "=", created.id)
			.execute();
		await ensureAtriumMemberForTenant(seed.org.id, authId);
		expect(postMemberCount).toBe(1);
		expect(memberPatches).toEqual([{ user_id: authId, role: "admin" }]);
		expect((await memberRow(seed.org.id, authId))?.role).toBe("admin");
		expect(membersByOrg.get((await linkRow(seed.org.id))?.atrium_org_id ?? "")?.[0]?.role).toBe(
			"admin",
		);

		await ensureAtriumMemberForTenant(seed.org.id, seed.masterUser.authServiceId);
		expect((await memberRow(seed.org.id, seed.masterUser.authServiceId))?.role).toBe("admin");
		expect(memberPosts.at(-1)?.role).toBe("admin");

		deleteMemberStatus = 204;
		await UserService.deleteUser(created.id);
		const removed = await memberRow(seed.org.id, authId);
		expect(removed?.action).toBe("remove");
		expect(removed?.status).toBe("linked");
		expect(removed?.last_error).toBeNull();
		expect(removed?.next_attempt_at).toBeNull();
		expect(memberDeletePaths).toEqual([authId]);
		const listed = membersByOrg.get((await linkRow(seed.org.id))?.atrium_org_id ?? "") ?? [];
		expect(listed.some(member => member.user_id === authId)).toBe(false);
		expect(listed.some(member => member.user_id === seed.masterUser.authServiceId)).toBe(true);
	});

	test("member add waits until the Atrium org exists", async () => {
		failOrgPostsRemaining = 1;
		const seed = await seedOrg({ orgSlug: `wait-${tag()}` });
		const authId = `wait-${tag()}`;
		await UserService.createMembershipForExistingIdentity({
			email: `wait-${tag()}@example.invalid`,
			full_name: "Waiting User",
			auth_service_id: authId,
			org_id: seed.org.id,
			role_id: seed.roles.developer.id,
		});
		expect((await linkRow(seed.org.id))?.status).toBe("failed");
		const waiting = await memberRow(seed.org.id, authId);
		expect(waiting?.status).toBe("pending");
		expect(waiting?.last_error).toBe("Atrium organization is not linked yet");
		expect(postMemberCount).toBe(0);

		await ensureAtriumMemberForTenant(seed.org.id, authId);
		expect((await linkRow(seed.org.id))?.status).toBe("linked");
		expect((await memberRow(seed.org.id, authId))?.status).toBe("linked");
		expect((await memberRow(seed.org.id, authId))?.role).toBe("member");
		expect(postMemberCount).toBe(1);
	});

	test("a missing membership and an early removal do not call Atrium", async () => {
		const absentOrg = randomUUID();
		await ensureAtriumMemberForTenant(absentOrg, "user-missing");
		const missing = await memberRow(absentOrg, "user-missing");
		expect(missing?.status).toBe("failed");
		expect(missing?.last_error).toBe("membership was not found");
		expect(postOrgCount).toBe(0);
		expect(postMemberCount).toBe(0);

		const earlyOrg = randomUUID();
		await recordAtriumMemberRemoval(earlyOrg, "user-early");
		const early = await memberRow(earlyOrg, "user-early");
		expect(early?.status).toBe("unsupported");
		expect(early?.last_error).toBe(
			"member removal was recorded before an Atrium organization was linked",
		);
		expect(deleteMemberCount).toBe(0);
	});

	test("the selector lists only linked tenants the user belongs to", async () => {
		const alpha = await seedOrg({ orgName: "Alpha Tenant", orgSlug: `alpha-${tag()}` });
		const zulu = await seedOrg({ orgName: "Zulu Tenant", orgSlug: `zulu-${tag()}` });
		const other = await seedOrg({ orgName: "Other Tenant", orgSlug: `other-${tag()}` });
		await ensureAtriumOrgForTenant(alpha.org.id);
		await ensureAtriumOrgForTenant(zulu.org.id);
		await ensureAtriumOrgForTenant(other.org.id);
		const person = await seedUser(alpha.org.id, alpha.roles.viewer.id);
		const db = await getDB();
		await db
			.insertInto("users")
			.values({
				id: randomUUID(),
				email: `zulu-${tag()}@example.invalid`,
				org_id: zulu.org.id,
				role_id: zulu.roles.viewer.id,
				auth_service_id: person.authServiceId,
				full_name: "Shared User",
				is_active: true,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.execute();

		const both = await listSelectableAtriumOrgs(person.authServiceId);
		expect(both.map(item => item.orgId)).toEqual([alpha.org.id, zulu.org.id]);
		expect(both.map(item => item.name)).toEqual(["Alpha Tenant", "Zulu Tenant"]);
		expect(both.every(item => item.atriumOrgId.length > 0)).toBe(true);

		await db
			.updateTable("users")
			.set({ is_active: false })
			.where("org_id", "=", zulu.org.id)
			.where("auth_service_id", "=", person.authServiceId)
			.execute();
		expect((await listSelectableAtriumOrgs(person.authServiceId)).map(item => item.orgId)).toEqual([
			alpha.org.id,
		]);

		await db
			.updateTable("atrium_org_link")
			.set({ status: "pending" })
			.where("org_id", "=", alpha.org.id)
			.execute();
		expect(await listSelectableAtriumOrgs(person.authServiceId)).toEqual([]);
	});

	test("stored Atrium errors drop secrets and email addresses", async () => {
		failOrgPostsRemaining = 1;
		orgPostStatus = 400;
		orgPostDescription = "secret=fixture-not-a-secret person@example.invalid";
		const id = await OrgService.createOrg({ name: "Redacted", slug: `redact-${tag()}` });
		const row = await linkRow(id);
		expect(row?.status).toBe("failed");
		expect(row?.last_error ?? "").not.toContain("fixture-not-a-secret");
		expect(row?.last_error ?? "").not.toContain("example.invalid");
		expect(row?.last_error ?? "").toContain("[redacted]");

		tokenStatus = 500;
		resetAtriumManagementTokenForTests();
		const tokenOrg = await OrgService.createOrg({ name: "Token", slug: `token-${tag()}` });
		expect((await linkRow(tokenOrg))?.last_error).toBe("Atrium management token request failed");
		expect((await linkRow(tokenOrg))?.status).toBe("failed");
	});

	test("the retry worker waits for next_attempt_at", async () => {
		failOrgPostsRemaining = 1;
		const id = await OrgService.createOrg({ name: "Backoff", slug: `backoff-${tag()}` });
		const db = await getDB();
		const later = new Date(Date.now() + 60 * 60 * 1000);
		await db
			.updateTable("atrium_org_link")
			.set({ next_attempt_at: later })
			.where("org_id", "=", id)
			.execute();
		const before = await linkRow(id);
		await retryAtriumOrgLinks(new Date());
		const waiting = await linkRow(id);
		expect(waiting?.status).toBe("failed");
		expect(waiting?.attempt_count).toBe(before?.attempt_count);
		expect(waiting?.atrium_org_id).toBeNull();

		const result = await retryAtriumOrgLinks(new Date(later.getTime() + 1000));
		expect(result.orgs).toBeGreaterThan(0);
		expect((await linkRow(id))?.status).toBe("linked");
	});

	test("resolve accepts only a linked Atrium org id", async () => {
		const orgId = randomUUID();
		const atriumId = `atr${tag()}`;
		await insertLink(orgId, atriumId, "pending");
		expect(await resolveLinkedEnvSyncOrgId(atriumId)).toBeNull();
		const db = await getDB();
		for (const status of ["failed", "delete_pending", "deleted"] as const) {
			await db.updateTable("atrium_org_link").set({ status }).where("org_id", "=", orgId).execute();
			expect(await resolveLinkedEnvSyncOrgId(atriumId)).toBeNull();
		}
		await db
			.updateTable("atrium_org_link")
			.set({ status: "linked" })
			.where("org_id", "=", orgId)
			.execute();
		expect(await resolveLinkedEnvSyncOrgId(atriumId)).toBe(orgId);
		expect(await resolveLinkedEnvSyncOrgId(`atr${tag()}`)).toBeNull();
	});

	test("a member delete 404 is already removed", async () => {
		const seed = await seedOrg({ orgSlug: `gone-member-${tag()}` });
		const authId = `gone-${tag()}`;
		const created = await UserService.createMembershipForExistingIdentity({
			email: `gone-${tag()}@example.invalid`,
			full_name: "Gone User",
			auth_service_id: authId,
			org_id: seed.org.id,
			role_id: seed.roles.viewer.id,
		});
		deleteMemberStatus = 404;
		await UserService.deleteUser(created.id);
		const removed = await memberRow(seed.org.id, authId);
		expect(removed?.status).toBe("linked");
		expect(removed?.action).toBe("remove");
		expect(removed?.last_error).toBeNull();
		expect(removed?.next_attempt_at).toBeNull();
		expect(memberDeletePaths).toContain(authId);
	});

	test("deactivation removes the member and reactivation adds them", async () => {
		const seed = await seedOrg({ orgSlug: `active-${tag()}` });
		const authId = `active-${tag()}`;
		const created = await UserService.createMembershipForExistingIdentity({
			email: `active-${tag()}@example.invalid`,
			full_name: "Active User",
			auth_service_id: authId,
			org_id: seed.org.id,
			role_id: seed.roles.viewer.id,
		});
		const atriumId = (await linkRow(seed.org.id))?.atrium_org_id ?? "";
		expect(membersByOrg.get(atriumId)?.some(member => member.user_id === authId)).toBe(true);
		const db = await getDB();
		await db.updateTable("users").set({ is_active: false }).where("id", "=", created.id).execute();
		deleteMemberStatus = 204;
		const posts = postMemberCount;
		await ensureAtriumMemberForTenant(seed.org.id, authId);
		expect(memberDeletePaths).toContain(authId);
		expect((await memberRow(seed.org.id, authId))?.action).toBe("remove");
		expect((await memberRow(seed.org.id, authId))?.status).toBe("linked");
		expect(membersByOrg.get(atriumId)?.some(member => member.user_id === authId)).toBe(false);

		await db.updateTable("users").set({ is_active: true }).where("id", "=", created.id).execute();
		await ensureAtriumMemberForTenant(seed.org.id, authId);
		expect(postMemberCount).toBe(posts + 1);
		expect((await memberRow(seed.org.id, authId))?.action).toBe("add");
		expect((await memberRow(seed.org.id, authId))?.status).toBe("linked");
		expect(membersByOrg.get(atriumId)?.some(member => member.user_id === authId)).toBe(true);
	});

	test("a failed member removal is retried by the worker", async () => {
		const seed = await seedOrg({ orgSlug: `retry-member-${tag()}` });
		const authId = `retry-${tag()}`;
		const created = await UserService.createMembershipForExistingIdentity({
			email: `retry-${tag()}@example.invalid`,
			full_name: "Retry User",
			auth_service_id: authId,
			org_id: seed.org.id,
			role_id: seed.roles.developer.id,
		});
		deleteMemberStatus = 204;
		failDeleteMemberIds.add(authId);
		await UserService.deleteUser(created.id);
		const failed = await memberRow(seed.org.id, authId);
		expect(failed?.status).toBe("failed");
		expect(failed?.action).toBe("remove");
		expect(failed?.next_attempt_at).toBeTruthy();
		expect(failed?.last_error ?? "").not.toContain("@");
		expect(failed?.attempt_count).toBeGreaterThan(0);
		const attempts = failed?.attempt_count ?? 0;
		await retryAtriumOrgLinks(new Date());
		expect((await memberRow(seed.org.id, authId))?.attempt_count).toBe(attempts);

		const later = new Date((failed?.next_attempt_at?.getTime() ?? 0) + 1000);
		await retryAtriumOrgLinks(later);
		const done = await memberRow(seed.org.id, authId);
		expect(done?.status).toBe("linked");
		expect(done?.action).toBe("remove");
		expect(done?.last_error).toBeNull();
		expect(done?.next_attempt_at).toBeNull();
	});

	test("a 404 for a stored Atrium id is a conflict and does not adopt the slug", async () => {
		const id = await OrgService.createOrg({ name: "Stored", slug: `stored-${tag()}` });
		const row = await linkRow(id);
		const atriumId = row?.atrium_org_id ?? "";
		expect(atriumId).not.toBe("");
		const previous = orgsById.get(atriumId);
		orgsById.delete(atriumId);
		if (previous) slugToId.delete(previous.slug);
		const stable = atriumSlugForEnvSyncOrg(id);
		const otherId = `atr${tag()}`;
		rememberOrg({ id: otherId, name: "Other Slug Org", slug: stable });
		const posts = postOrgCount;
		const patches = orgPatches.length;

		const result = await ensureAtriumOrgForTenant(id);
		expect(result.status).toBe("failed");
		expect(result.atriumOrgId).toBe(atriumId);
		const saved = await linkRow(id);
		expect(saved?.status).toBe("failed");
		expect(saved?.atrium_org_id).toBe(atriumId);
		expect(saved?.last_error).toBe(STORED_ATRIUM_ORG_MISSING);
		expect(saved?.next_attempt_at).toBeNull();
		expect(postOrgCount).toBe(posts);
		expect(orgPatches.length).toBe(patches);
		expect(orgsById.get(otherId)?.name).toBe("Other Slug Org");
		expect(await resolveLinkedEnvSyncOrgId(atriumId)).toBeNull();

		await retryAtriumOrgLinks(new Date(0));
		expect((await linkRow(id))?.atrium_org_id).toBe(atriumId);
		expect((await linkRow(id))?.status).toBe("failed");
		expect(orgsById.get(otherId)?.name).toBe("Other Slug Org");
	});

	test("legacy delete and member rows are picked up by the worker", async () => {
		const id = await OrgService.createOrg({ name: "Legacy Org", slug: `legacy-${tag()}` });
		const linked = await linkRow(id);
		const atriumId = linked?.atrium_org_id ?? "";
		const db = await getDB();
		const later = new Date(Date.now() + 24 * 60 * 60 * 1000);
		await db
			.updateTable("atrium_org_link")
			.set({
				status: "delete_pending",
				last_error: LEGACY_ATRIUM_ORG_DELETE_ERROR,
				next_attempt_at: later,
				updated_at: new Date(0),
			})
			.where("org_id", "=", id)
			.execute();
		const memberOrg = await OrgService.createOrg({ name: "Legacy Member", slug: `legacy-member-${tag()}` });
		const memberAtriumId = (await linkRow(memberOrg))?.atrium_org_id ?? "";
		expect(memberAtriumId).not.toBe("");
		const authId = `legacy-${tag()}`;
		const sameOrgMember = `legacy-same-${tag()}`;
		const earlyId = `early-${tag()}`;
		const now = new Date();
		await db
			.insertInto("atrium_org_member_link")
			.values([
				{
					org_id: memberOrg,
					auth_service_id: authId,
					action: "remove",
					status: "unsupported",
					role: "member",
					attempt_count: 1,
					last_error: LEGACY_ATRIUM_MEMBER_REMOVE_ERROR,
					last_attempt_at: now,
					next_attempt_at: later,
					created_at: now,
					updated_at: new Date(0),
				},
				{
					org_id: id,
					auth_service_id: sameOrgMember,
					action: "remove",
					status: "unsupported",
					role: "member",
					attempt_count: 1,
					last_error: LEGACY_ATRIUM_MEMBER_REMOVE_ERROR,
					last_attempt_at: now,
					next_attempt_at: later,
					created_at: now,
					updated_at: new Date(0),
				},
			])
			.execute();
		await db
			.insertInto("atrium_org_member_link")
			.values({
				org_id: memberOrg,
				auth_service_id: earlyId,
				action: "remove",
				status: "unsupported",
				role: "member",
				attempt_count: 0,
				last_error: "member removal was recorded before an Atrium organization was linked",
				last_attempt_at: now,
				next_attempt_at: null,
				created_at: now,
				updated_at: new Date(0),
			})
			.execute();
		deleteOrgStatus = 204;
		deleteMemberStatus = 204;
		await retryAtriumOrgLinks(new Date());
		expect(orgDeletePaths).toContain(atriumId);
		expect((await linkRow(id))?.status).toBe("deleted");
		expect((await linkRow(id))?.atrium_org_id).toBe(atriumId);
		expect(memberDeletePaths).toContain(authId);
		expect(memberDeletePaths).toContain(sameOrgMember);
		expect(memberDeletePaths).not.toContain(earlyId);
		const member = await memberRow(memberOrg, authId);
		expect(member?.status).toBe("linked");
		expect(member?.action).toBe("remove");
		expect(member?.last_error).toBeNull();
		const sameOrg = await memberRow(id, sameOrgMember);
		expect(sameOrg?.status).toBe("linked");
		expect(sameOrg?.action).toBe("remove");
		expect(sameOrg?.last_error).toBeNull();
		expect((await memberRow(memberOrg, earlyId))?.status).toBe("unsupported");

		const goneId = `gone-${tag()}`;
		await db
			.insertInto("atrium_org_member_link")
			.values({
				org_id: id,
				auth_service_id: goneId,
				action: "remove",
				status: "unsupported",
				role: "member",
				attempt_count: 1,
				last_error: LEGACY_ATRIUM_MEMBER_REMOVE_ERROR,
				last_attempt_at: now,
				next_attempt_at: later,
				created_at: now,
				updated_at: new Date(0),
			})
			.execute();
		await retryAtriumOrgLinks(new Date());
		expect(memberDeletePaths).not.toContain(goneId);
		const gone = await memberRow(id, goneId);
		expect(gone?.status).toBe("linked");
		expect(gone?.action).toBe("remove");
		expect(gone?.last_error).toBeNull();
	});

	test("a paused sync does not write a link or call Atrium", async () => {
		setAtriumOrgSyncPausedForTests(true);
		const id = randomUUID();
		expect(await ensureAtriumOrgForTenant(id)).toEqual({
			orgId: id,
			atriumOrgId: null,
			status: "pending",
		});
		expect(await retireAtriumOrgForTenant(id)).toEqual({
			orgId: id,
			atriumOrgId: null,
			status: "delete_pending",
		});
		expect(await linkRow(id)).toBeUndefined();
		expect(postOrgCount).toBe(0);
		expect(await retryAtriumOrgLinks()).toEqual({ orgs: 0, members: 0 });
	});
});
