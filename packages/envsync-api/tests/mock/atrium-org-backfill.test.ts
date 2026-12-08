import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { resetAtriumManagementTokenForTests } from "@/helpers/atrium-management";
import { atriumSlugForEnvSyncOrg, STORED_ATRIUM_ORG_MISSING } from "@/services/atrium-org-link.service";
import {
	parseAtriumBackfillArgs,
	runAtriumOrgBackfill,
	type AtriumBackfillOptions,
	type AtriumBackfillSummary,
} from "@/services/atrium-org-backfill";
import { setAtriumOrgSyncPausedForTests } from "@/services/atrium-org-link.service";
import { config } from "@/utils/env";

import { getDB, seedOrg, seedUser } from "../helpers/db";

type StoredOrg = { id: string; name: string; slug: string };
type StoredMember = { user_id: string; role: string };

const originalFetch = globalThis.fetch.bind(globalThis);

const orgsById = new Map<string, StoredOrg>();
const slugToId = new Map<string, string>();
const membersByOrg = new Map<string, StoredMember[]>();
const callTimes: number[] = [];
const mutations: string[] = [];
const reads: string[] = [];

let failOrgPostsRemaining = 0;
let failMemberPostsRemaining = 0;
let postOrgCount = 0;
let postMemberCount = 0;
let patchCount = 0;

function resetAtrium() {
	orgsById.clear();
	slugToId.clear();
	membersByOrg.clear();
	callTimes.length = 0;
	mutations.length = 0;
	reads.length = 0;
	failOrgPostsRemaining = 0;
	failMemberPostsRemaining = 0;
	postOrgCount = 0;
	postMemberCount = 0;
	patchCount = 0;
}

function tag() {
	return randomUUID().slice(0, 8);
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

function noteCall(method: string, path: string) {
	callTimes.push(Date.now());
	if (method === "GET") {
		reads.push(path);
		return;
	}
	if (method === "POST" && path === "/oauth/token") return;
	mutations.push(`${method} ${path}`);
}

function atriumResponse(url: string, init?: RequestInit): Response {
	const path = new URL(url).pathname;
	const method = (init?.method ?? "GET").toUpperCase();
	noteCall(method, path);
	if (path === "/oauth/token") {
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
		if (failOrgPostsRemaining > 0) {
			failOrgPostsRemaining -= 1;
			return Response.json({ error: "server_error" }, { status: 500 });
		}
		postOrgCount += 1;
		const body = jsonBody(init);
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
		patchCount += 1;
		const body = jsonBody(init);
		if (typeof body.name === "string") org.name = body.name;
		if (typeof body.slug === "string" && body.slug !== org.slug) {
			slugToId.delete(org.slug);
			org.slug = body.slug;
			slugToId.set(org.slug, org.id);
		}
		return Response.json(org);
	}
	if (parts.length === 3 && method === "DELETE") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		orgsById.delete(org.id);
		slugToId.delete(org.slug);
		membersByOrg.delete(org.id);
		return new Response(null, { status: 204 });
	}
	if (parts[3] === "members" && parts.length === 4 && method === "GET") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		const listed = membersByOrg.get(org.id) ?? [];
		return Response.json(
			listed.map(member => ({ ...member, note: "hidden-member-field" })),
		);
	}
	if (parts[3] === "members" && parts.length === 4 && method === "POST") {
		if (failMemberPostsRemaining > 0) {
			failMemberPostsRemaining -= 1;
			return Response.json({ error: "server_error" }, { status: 500 });
		}
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		postMemberCount += 1;
		const body = jsonBody(init);
		const member = {
			user_id: typeof body.user_id === "string" ? body.user_id : "",
			role: typeof body.role === "string" ? body.role : "",
		};
		const listed = membersByOrg.get(org.id) ?? [];
		listed.push(member);
		membersByOrg.set(org.id, listed);
		return Response.json(member, { status: 201 });
	}
	if (parts[3] === "members" && parts.length === 5 && method === "PATCH") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		const body = jsonBody(init);
		const role = body.role === "admin" || body.role === "member" ? body.role : "";
		const listed = membersByOrg.get(org.id) ?? [];
		const member = listed.find(item => item.user_id === parts[4]);
		if (!member) return Response.json({ error: "not_found" }, { status: 404 });
		member.role = role;
		patchCount += 1;
		return Response.json({ org_id: org.id, user_id: member.user_id, role });
	}
	if (parts[3] === "members" && parts.length === 5 && method === "DELETE") {
		if (!org) return Response.json({ error: "not_found" }, { status: 404 });
		const listed = membersByOrg.get(org.id) ?? [];
		membersByOrg.set(
			org.id,
			listed.filter(member => member.user_id !== parts[4]),
		);
		return new Response(null, { status: 204 });
	}
	return Response.json({ error: "not_found" }, { status: 404 });
}

function summaryOf(lines: string[]): AtriumBackfillSummary {
	const line = lines.find(item => item.startsWith("summary "));
	if (!line) throw new Error("summary missing");
	const summary = {} as AtriumBackfillSummary;
	for (const part of line.slice("summary ".length).split(" ")) {
		const [key, value] = part.split("=");
		if (!key || value === undefined) continue;
		(summary as Record<string, number>)[key] = Number(value);
	}
	return summary;
}

async function scopedSnapshot(orgIds: string[]) {
	const db = await getDB();
	const links = await db
		.selectFrom("atrium_org_link")
		.selectAll()
		.where("org_id", "in", orgIds)
		.orderBy("org_id")
		.execute();
	const members = await db
		.selectFrom("atrium_org_member_link")
		.selectAll()
		.where("org_id", "in", orgIds)
		.orderBy("org_id")
		.orderBy("auth_service_id")
		.execute();
	const orgs = await db
		.selectFrom("orgs")
		.select(["id", "name", "slug", "updated_at"])
		.where("id", "in", orgIds)
		.orderBy("id")
		.execute();
	const users = await db
		.selectFrom("users")
		.select(["id", "is_active", "auth_service_id", "updated_at"])
		.where("org_id", "in", orgIds)
		.orderBy("id")
		.execute();
	return JSON.stringify({ links, members, orgs, users });
}

function run(
	orgIds: string[],
	extra?: Partial<AtriumBackfillOptions> & {
		afterOrg?: (orgId: string) => void | Promise<void>;
	},
) {
	return runAtriumOrgBackfill(
		{
			apply: extra?.apply ?? false,
			batchSize: extra?.batchSize ?? 25,
			delayMs: extra?.delayMs ?? 0,
			orgIds,
			afterOrgId: extra?.afterOrgId ?? null,
		},
		extra?.afterOrg ? { afterOrg: extra.afterOrg } : undefined,
	);
}

describe.serial("atrium org backfill", () => {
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
		resetAtriumManagementTokenForTests();
		globalThis.fetch = originalFetch;
	});

	test("parses batch size, delay, and rate", () => {
		const parsed = parseAtriumBackfillArgs([
			"--batch-size",
			"10",
			"--delay-ms",
			"50",
			"--rps",
			"2",
			"--apply",
		]);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.options.batchSize).toBe(10);
		expect(parsed.options.delayMs).toBe(500);
		expect(parsed.options.apply).toBe(true);
		expect(parsed.options.orgIds).toBeNull();

		const paused = parseAtriumBackfillArgs(["--delay-ms", "0"]);
		expect(paused.ok).toBe(true);
		if (paused.ok) expect(paused.options.delayMs).toBe(0);

		const onlyRps = parseAtriumBackfillArgs(["--rps", "4"]);
		expect(onlyRps.ok).toBe(true);
		if (onlyRps.ok) expect(onlyRps.options.delayMs).toBe(250);

		expect(parseAtriumBackfillArgs(["--batch-size", "0"]).ok).toBe(false);
		expect(parseAtriumBackfillArgs(["--org", "org-1", "--after-org", "org-2"]).ok).toBe(false);
		const help = parseAtriumBackfillArgs(["--help"]);
		expect(help.ok).toBe(false);
		if (!help.ok) expect(help.exitCode).toBe(0);
	});

	test("dry-run reports counts and writes nothing", async () => {
		const seed = await seedOrg({ orgName: `Dry ${tag()}` });
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		const hidden = await seedUser(seed.org.id, seed.roles.developer.id);
		const inactive = await seedUser(seed.org.id, seed.roles.viewer.id);
		const missing = await seedUser(seed.org.id, seed.roles.viewer.id);
		const hiddenAuth = "directory-user-hidden";
		const db = await getDB();
		await db
			.updateTable("users")
			.set({ auth_service_id: hiddenAuth })
			.where("id", "=", hidden.id)
			.execute();
		await db.updateTable("users").set({ is_active: false }).where("id", "=", inactive.id).execute();
		await db.updateTable("users").set({ auth_service_id: null }).where("id", "=", missing.id).execute();

		const before = await scopedSnapshot([seed.org.id]);
		const result = await run([seed.org.id]);
		const after = await scopedSnapshot([seed.org.id]);

		expect(after).toBe(before);
		expect(mutations).toEqual([]);
		expect(postOrgCount).toBe(0);
		expect(postMemberCount).toBe(0);
		expect(patchCount).toBe(0);
		expect(result.exitCode).toBe(0);
		const summary = summaryOf(result.lines);
		expect(summary.create_atrium_org).toBe(1);
		expect(summary.member_add).toBe(3);
		expect(summary.member_skipped_inactive).toBe(1);
		expect(summary.member_skipped_no_atrium_user).toBe(1);
		expect(summary.creates).toBe(4);
		expect(summary.updates).toBe(0);
		expect(summary.conflicts).toBe(0);
		expect(summary.failures).toBe(0);
		const output = result.lines.join("\n");
		expect(output.includes("@")).toBe(false);
		expect(output.includes(hiddenAuth)).toBe(false);
		expect(output.includes(seed.masterUser.email)).toBe(false);
		expect(output.includes(developer.email)).toBe(false);
		expect(output.includes(hidden.email)).toBe(false);
		expect(output.includes("hidden-member-field")).toBe(false);
		expect(output.startsWith("atrium-org-backfill mode=dry-run")).toBe(true);
	});

	test("apply links tenants and members and a second apply changes nothing", async () => {
		const seed = await seedOrg({ orgName: `Apply ${tag()}`, orgSlug: `apply-${tag()}` });
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		const first = await run([seed.org.id], { apply: true });
		expect(first.exitCode).toBe(0);
		expect(summaryOf(first.lines).create_atrium_org).toBe(1);
		expect(summaryOf(first.lines).member_add).toBe(2);
		expect(postOrgCount).toBe(1);
		expect(postMemberCount).toBe(2);
		const db = await getDB();
		const link = await db
			.selectFrom("atrium_org_link")
			.selectAll()
			.where("org_id", "=", seed.org.id)
			.executeTakeFirst();
		expect(link?.status).toBe("linked");
		expect(link?.atrium_org_id).toBeTruthy();
		const memberLinks = await db
			.selectFrom("atrium_org_member_link")
			.select(["auth_service_id", "status", "role"])
			.where("org_id", "=", seed.org.id)
			.orderBy("auth_service_id")
			.execute();
		expect(memberLinks).toHaveLength(2);
		expect(memberLinks.every(row => row.status === "linked")).toBe(true);
		const roles = new Map(memberLinks.map(row => [row.auth_service_id, row.role]));
		expect(roles.get(seed.masterUser.authServiceId)).toBe("admin");
		expect(roles.get(developer.authServiceId)).toBe("member");

		const posts = postOrgCount;
		const memberPosts = postMemberCount;
		const patches = patchCount;
		const stamp = link?.updated_at?.toISOString();
		const second = await run([seed.org.id], { apply: true });
		expect(second.exitCode).toBe(0);
		const again = summaryOf(second.lines);
		expect(again.creates).toBe(0);
		expect(again.updates).toBe(0);
		expect(again.create_atrium_org).toBe(0);
		expect(again.link_by_slug).toBe(0);
		expect(again.update_profile).toBe(0);
		expect(again.member_add).toBe(0);
		expect(again.already_linked).toBe(1);
		expect(again.member_already_linked).toBe(2);
		expect(postOrgCount).toBe(posts);
		expect(postMemberCount).toBe(memberPosts);
		expect(patchCount).toBe(patches);
		const relink = await db
			.selectFrom("atrium_org_link")
			.select(["updated_at", "status"])
			.where("org_id", "=", seed.org.id)
			.executeTakeFirst();
		expect(relink?.status).toBe("linked");
		expect(relink?.updated_at?.toISOString()).toBe(stamp);

		await db.deleteFrom("atrium_org_member_link").where("org_id", "=", seed.org.id).execute();
		const repaired = await run([seed.org.id], { apply: true });
		expect(repaired.exitCode).toBe(0);
		expect(summaryOf(repaired.lines).creates).toBe(0);
		expect(summaryOf(repaired.lines).updates).toBe(0);
		expect(summaryOf(repaired.lines).member_add).toBe(0);
		expect(summaryOf(repaired.lines).member_already_linked).toBe(2);
		expect(postMemberCount).toBe(memberPosts);
		const restored = await db
			.selectFrom("atrium_org_member_link")
			.select(["auth_service_id"])
			.where("org_id", "=", seed.org.id)
			.execute();
		expect(restored).toHaveLength(2);

		const quiet = await run([seed.org.id], { apply: true });
		expect(summaryOf(quiet.lines).creates).toBe(0);
		expect(summaryOf(quiet.lines).updates).toBe(0);
		expect(postOrgCount).toBe(posts);
		expect(postMemberCount).toBe(memberPosts);
	});

	test("adopts an existing Atrium org by slug without creating another", async () => {
		const seed = await seedOrg({ orgName: `Slug ${tag()}`, orgSlug: `slug-${tag()}` });
		const atriumId = `atr${tag()}`;
		rememberOrg({ id: atriumId, name: "Stale", slug: atriumSlugForEnvSyncOrg(seed.org.id) });
		const preview = await run([seed.org.id]);
		expect(summaryOf(preview.lines).link_by_slug).toBe(1);
		expect(summaryOf(preview.lines).create_atrium_org).toBe(0);
		expect(postOrgCount).toBe(0);
		expect(mutations).toEqual([]);

		const applied = await run([seed.org.id], { apply: true });
		expect(applied.exitCode).toBe(0);
		expect(summaryOf(applied.lines).link_by_slug).toBe(1);
		expect(summaryOf(applied.lines).updates).toBe(1);
		expect(postOrgCount).toBe(0);
		expect(orgsById.size).toBe(1);
		const db = await getDB();
		const link = await db
			.selectFrom("atrium_org_link")
			.select(["atrium_org_id", "status"])
			.where("org_id", "=", seed.org.id)
			.executeTakeFirst();
		expect(link?.atrium_org_id).toBe(atriumId);
		expect(link?.status).toBe("linked");

		const second = await run([seed.org.id], { apply: true });
		expect(summaryOf(second.lines).creates).toBe(0);
		expect(summaryOf(second.lines).updates).toBe(0);
		expect(postOrgCount).toBe(0);
	});

	test("a slug owned by another tenant is a conflict and dry-run writes nothing", async () => {
		const first = await seedOrg({ orgName: `Own ${tag()}`, orgSlug: `own-${tag()}` });
		const second = await seedOrg({ orgName: `Other ${tag()}`, orgSlug: `other-${tag()}` });
		const linked = await run([first.org.id], { apply: true });
		expect(linked.exitCode).toBe(0);
		const db = await getDB();
		const owner = await db
			.selectFrom("atrium_org_link")
			.select(["atrium_org_id"])
			.where("org_id", "=", first.org.id)
			.executeTakeFirst();
		const atriumId = owner?.atrium_org_id ?? "";
		expect(atriumId).not.toBe("");
		slugToId.set(atriumSlugForEnvSyncOrg(second.org.id), atriumId);
		const nameBefore = orgsById.get(atriumId)?.name;

		const before = await scopedSnapshot([second.org.id]);
		const posts = postOrgCount;
		const mutationMark = mutations.length;
		const preview = await run([second.org.id]);
		expect(preview.exitCode).toBe(2);
		expect(summaryOf(preview.lines).conflicts).toBe(1);
		expect(summaryOf(preview.lines).creates).toBe(0);
		expect(await scopedSnapshot([second.org.id])).toBe(before);
		expect(postOrgCount).toBe(posts);
		expect(mutations.slice(mutationMark)).toEqual([]);

		const applied = await run([second.org.id], { apply: true });
		expect(applied.exitCode).toBe(2);
		expect(summaryOf(applied.lines).conflicts).toBe(1);
		expect(postOrgCount).toBe(posts);
		expect(orgsById.get(atriumId)?.name).toBe(nameBefore);
		const row = await db
			.selectFrom("atrium_org_link")
			.select(["status", "last_error", "atrium_org_id"])
			.where("org_id", "=", second.org.id)
			.executeTakeFirst();
		expect(row?.status).toBe("failed");
		expect(row?.atrium_org_id).toBeNull();
		expect(row?.last_error).toBe("Atrium organization is already linked to another tenant");
		const still = await db
			.selectFrom("atrium_org_link")
			.select(["atrium_org_id", "status"])
			.where("org_id", "=", first.org.id)
			.executeTakeFirst();
		expect(still?.atrium_org_id).toBe(atriumId);
		expect(still?.status).toBe("linked");
	});

	test("an org filter does not link the other tenant", async () => {
		const kept = await seedOrg({ orgName: `Kept ${tag()}` });
		const other = await seedOrg({ orgName: `Left ${tag()}` });
		const parsed = parseAtriumBackfillArgs(["--org", kept.org.id, "--apply", "--delay-ms", "0"]);
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		const result = await runAtriumOrgBackfill(parsed.options);
		expect(result.exitCode).toBe(0);
		expect(summaryOf(result.lines).orgs).toBe(1);
		const db = await getDB();
		const linked = await db
			.selectFrom("atrium_org_link")
			.select(["status"])
			.where("org_id", "=", kept.org.id)
			.executeTakeFirst();
		expect(linked?.status).toBe("linked");
		const skipped = await db
			.selectFrom("atrium_org_link")
			.select(["org_id"])
			.where("org_id", "=", other.org.id)
			.executeTakeFirst();
		expect(skipped).toBeUndefined();
	});

	test("batch size pages the selected tenants", async () => {
		const seeds = await Promise.all([seedOrg(), seedOrg(), seedOrg()]);
		const ids = seeds.map(seed => seed.org.id);
		const result = await run(ids, { batchSize: 1 });
		expect(summaryOf(result.lines).pages).toBe(3);
		expect(summaryOf(result.lines).orgs).toBe(3);
		const wider = await run(ids, { batchSize: 2 });
		expect(summaryOf(wider.lines).pages).toBe(2);
		expect(summaryOf(wider.lines).orgs).toBe(3);
	});

	test("delay spaces management reads", async () => {
		const seed = await seedOrg();
		await run([seed.org.id], { delayMs: 40 });
		expect(callTimes.length).toBeGreaterThanOrEqual(2);
		expect((callTimes[1] ?? 0) - (callTimes[0] ?? 0)).toBeGreaterThanOrEqual(35);
	});

	test("a failed create retries once and a later run does not duplicate it", async () => {
		const seed = await seedOrg({ orgName: `Retry ${tag()}` });
		failOrgPostsRemaining = 1;
		const failed = await run([seed.org.id], { apply: true });
		expect(failed.exitCode).toBe(1);
		expect(summaryOf(failed.lines).failures).toBeGreaterThan(0);
		expect(summaryOf(failed.lines).create_atrium_org).toBe(0);
		expect(orgsById.size).toBe(0);
		const created = await run([seed.org.id], { apply: true });
		expect(created.exitCode).toBe(0);
		expect(summaryOf(created.lines).create_atrium_org).toBe(1);
		expect(postOrgCount).toBe(1);
		expect(orgsById.size).toBe(1);
		const posts = postOrgCount;
		const members = postMemberCount;
		const third = await run([seed.org.id], { apply: true });
		expect(summaryOf(third.lines).creates).toBe(0);
		expect(summaryOf(third.lines).updates).toBe(0);
		expect(postOrgCount).toBe(posts);
		expect(postMemberCount).toBe(members);
		expect(orgsById.size).toBe(1);
	});

	test("a stop after the first tenant resumes without a duplicate", async () => {
		const first = await seedOrg({ orgName: `Stop A ${tag()}` });
		const second = await seedOrg({ orgName: `Stop B ${tag()}` });
		const ids = [first.org.id, second.org.id].sort();
		await expect(
			run(ids, {
				apply: true,
				afterOrg: () => {
					throw new Error("stopped");
				},
			}),
		).rejects.toThrow("stopped");
		expect(postOrgCount).toBe(1);
		const db = await getDB();
		const done = await db
			.selectFrom("atrium_org_link")
			.select(["org_id", "status"])
			.where("org_id", "in", ids)
			.execute();
		expect(done).toHaveLength(1);
		expect(done[0]?.org_id).toBe(ids[0]);
		expect(done[0]?.status).toBe("linked");

		const resumed = await run(ids, { apply: true });
		expect(resumed.exitCode).toBe(0);
		expect(postOrgCount).toBe(2);
		expect(orgsById.size).toBe(2);
		expect(summaryOf(resumed.lines).create_atrium_org).toBe(1);
		expect(summaryOf(resumed.lines).already_linked).toBe(1);
		const quietPosts = postOrgCount;
		const quiet = await run(ids, { apply: true });
		expect(summaryOf(quiet.lines).creates).toBe(0);
		expect(summaryOf(quiet.lines).updates).toBe(0);
		expect(postOrgCount).toBe(quietPosts);
	});

	test("a retiring tenant is skipped and not recreated", async () => {
		const seed = await seedOrg({ orgName: `Retire ${tag()}` });
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("atrium_org_link")
			.values({
				org_id: seed.org.id,
				atrium_org_id: `atr${tag()}`,
				status: "delete_pending",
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
		const result = await run([seed.org.id], { apply: true });
		expect(result.exitCode).toBe(0);
		expect(summaryOf(result.lines).org_skipped).toBe(1);
		expect(summaryOf(result.lines).creates).toBe(0);
		expect(postOrgCount).toBe(0);
		expect(mutations.filter(item => item.startsWith("DELETE"))).toEqual([]);
		const row = await db
			.selectFrom("atrium_org_link")
			.select(["status"])
			.where("org_id", "=", seed.org.id)
			.executeTakeFirst();
		expect(row?.status).toBe("delete_pending");
	});

	test("a role change is counted and a second apply does not patch again", async () => {
		const seed = await seedOrg({ orgName: `Role ${tag()}`, orgSlug: `role-${tag()}` });
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		const first = await run([seed.org.id], { apply: true });
		expect(first.exitCode).toBe(0);
		const db = await getDB();
		await db
			.updateTable("users")
			.set({ role_id: seed.roles.master.id })
			.where("id", "=", developer.id)
			.execute();
		const patches = patchCount;
		const mutationMark = mutations.length;
		const preview = await run([seed.org.id]);
		expect(preview.exitCode).toBe(0);
		expect(summaryOf(preview.lines).member_role_update).toBe(1);
		expect(summaryOf(preview.lines).updates).toBe(1);
		expect(summaryOf(preview.lines).member_add).toBe(0);
		expect(patchCount).toBe(patches);
		expect(mutations.slice(mutationMark)).toEqual([]);

		const applied = await run([seed.org.id], { apply: true });
		expect(applied.exitCode).toBe(0);
		expect(summaryOf(applied.lines).member_role_update).toBe(1);
		expect(summaryOf(applied.lines).updates).toBe(1);
		expect(patchCount).toBe(patches + 1);
		const atriumId =
			(
				await db
					.selectFrom("atrium_org_link")
					.select("atrium_org_id")
					.where("org_id", "=", seed.org.id)
					.executeTakeFirst()
			)?.atrium_org_id ?? "";
		expect(membersByOrg.get(atriumId)?.find(member => member.user_id === developer.authServiceId)?.role).toBe(
			"admin",
		);

		const quietPatches = patchCount;
		const quiet = await run([seed.org.id], { apply: true });
		expect(summaryOf(quiet.lines).member_role_update).toBe(0);
		expect(summaryOf(quiet.lines).updates).toBe(0);
		expect(summaryOf(quiet.lines).creates).toBe(0);
		expect(patchCount).toBe(quietPatches);
	});

	test("an inactive member listed in Atrium is removed and the next apply is quiet", async () => {
		const seed = await seedOrg({ orgName: `Inactive ${tag()}`, orgSlug: `inactive-${tag()}` });
		const developer = await seedUser(seed.org.id, seed.roles.developer.id);
		const first = await run([seed.org.id], { apply: true });
		expect(first.exitCode).toBe(0);
		const db = await getDB();
		await db.updateTable("users").set({ is_active: false }).where("id", "=", developer.id).execute();
		const mutationMark = mutations.length;
		const preview = await run([seed.org.id]);
		expect(preview.exitCode).toBe(0);
		expect(summaryOf(preview.lines).member_remove).toBe(1);
		expect(summaryOf(preview.lines).member_skipped_inactive).toBe(0);
		expect(summaryOf(preview.lines).updates).toBe(1);
		expect(mutations.slice(mutationMark).filter(item => item.startsWith("DELETE"))).toEqual([]);

		const applied = await run([seed.org.id], { apply: true });
		expect(applied.exitCode).toBe(0);
		expect(summaryOf(applied.lines).member_remove).toBe(1);
		const atriumId =
			(
				await db
					.selectFrom("atrium_org_link")
					.select("atrium_org_id")
					.where("org_id", "=", seed.org.id)
					.executeTakeFirst()
			)?.atrium_org_id ?? "";
		expect(membersByOrg.get(atriumId)?.some(member => member.user_id === developer.authServiceId)).toBe(false);
		const removed = await db
			.selectFrom("atrium_org_member_link")
			.select(["status", "action"])
			.where("org_id", "=", seed.org.id)
			.where("auth_service_id", "=", developer.authServiceId)
			.executeTakeFirst();
		expect(removed?.status).toBe("linked");
		expect(removed?.action).toBe("remove");

		const quiet = await run([seed.org.id], { apply: true });
		expect(summaryOf(quiet.lines).member_remove).toBe(0);
		expect(summaryOf(quiet.lines).updates).toBe(0);
		expect(summaryOf(quiet.lines).creates).toBe(0);
		expect(summaryOf(quiet.lines).member_skipped_inactive).toBe(1);
	});

	test("a missing stored Atrium id is a conflict and does not adopt the slug", async () => {
		const seed = await seedOrg({ orgName: `Missing ${tag()}`, orgSlug: `missing-${tag()}` });
		const missingId = `atr${tag()}`;
		const otherId = `atr${tag()}`;
		const stable = atriumSlugForEnvSyncOrg(seed.org.id);
		rememberOrg({ id: otherId, name: "Slug Owner", slug: stable });
		const db = await getDB();
		const now = new Date();
		await db
			.insertInto("atrium_org_link")
			.values({
				org_id: seed.org.id,
				atrium_org_id: missingId,
				status: "linked",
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
		const before = await scopedSnapshot([seed.org.id]);
		const posts = postOrgCount;
		const mutationMark = mutations.length;
		reads.length = 0;
		const preview = await run([seed.org.id]);
		expect(preview.exitCode).toBe(2);
		expect(summaryOf(preview.lines).conflicts).toBe(1);
		expect(summaryOf(preview.lines).creates).toBe(0);
		expect(summaryOf(preview.lines).failures).toBe(0);
		expect(await scopedSnapshot([seed.org.id])).toBe(before);
		expect(postOrgCount).toBe(posts);
		expect(mutations.slice(mutationMark)).toEqual([]);
		expect(reads.some(path => path === `/api/orgs/${missingId}`)).toBe(true);
		expect(reads.some(path => path === `/api/orgs/${stable}`)).toBe(false);

		const applied = await run([seed.org.id], { apply: true });
		expect(applied.exitCode).toBe(2);
		expect(summaryOf(applied.lines).conflicts).toBe(1);
		expect(postOrgCount).toBe(posts);
		expect(orgsById.get(otherId)?.name).toBe("Slug Owner");
		const row = await db
			.selectFrom("atrium_org_link")
			.select(["status", "last_error", "atrium_org_id"])
			.where("org_id", "=", seed.org.id)
			.executeTakeFirst();
		expect(row?.status).toBe("failed");
		expect(row?.atrium_org_id).toBe(missingId);
		expect(row?.last_error).toBe(STORED_ATRIUM_ORG_MISSING);
	});
});
