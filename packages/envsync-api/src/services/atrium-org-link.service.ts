import {
	atriumManagementCall,
	atriumManagementConfigured,
	sanitizeAtriumDetail,
} from "@/helpers/atrium-management";
import { isUniqueViolation } from "@/helpers/postgres";
import { DB } from "@/libs/db";
import type { AtriumOrgLink, AtriumOrgLinkStatus, AtriumOrgMemberLink } from "@/types/db";
import type { Selectable } from "kysely";

/**
 * EnvSync is the source of truth for tenants and memberships.
 * Sync runs EnvSync → Atrium only.
 *
 * Atrium's organization API accepts name, slug, and logo. It has no metadata
 * field, so the stable external reference is a slug derived from the EnvSync
 * org id. Lookup uses the saved Atrium id first, then that slug, and creates
 * only when both are missing.
 *
 * `POST /api/orgs`, `PATCH /api/orgs/{id}`, and `POST /api/orgs/{id}/members`
 * are supported. There is no organization delete route and no member removal
 * route. Those actions are recorded and retried. A missing route stays in
 * `last_error` and does not roll back the EnvSync change.
 *
 * `ensureAtriumOrgForTenant` is the idempotent entry point for the backfill.
 * `planAtriumTenantBackfill` is the read-only preview of that same decision.
 */

const BACKOFF_BASE_MS = 5_000;
const BACKOFF_CAP_MS = 15 * 60 * 1000;
const RETRY_BATCH = 25;

export type EnsureAtriumOrgResult = {
	orgId: string;
	atriumOrgId: string | null;
	status: AtriumOrgLinkStatus;
};

export type SelectableAtriumOrg = {
	orgId: string;
	atriumOrgId: string;
	name: string;
	slug: string;
};

type LinkRow = Selectable<AtriumOrgLink>;
type MemberRow = Selectable<AtriumOrgMemberLink>;
type OrgProfile = { id: string; name: string; slug: string; logo_url: string | null };
type AtriumOrg = { id: string; name: string; slug: string };

let syncPaused = false;

/** Test seam. Production leaves sync running. Paused calls do not touch the network or the link rows. */
export function setAtriumOrgSyncPausedForTests(paused: boolean) {
	syncPaused = paused;
}

export function atriumOrgSyncPaused(): boolean {
	return syncPaused;
}

/** Stable Atrium slug for an EnvSync org id. It does not change when the tenant is renamed. */
export function atriumSlugForEnvSyncOrg(orgId: string): string {
	const cleaned = orgId.toLowerCase().replace(/[^a-z0-9]/g, "");
	const slug = `es${cleaned}`.slice(0, 64);
	return atriumSlugOk(slug) ? slug : "esorg";
}

export async function ensureAtriumOrgForTenant(orgId: string): Promise<EnsureAtriumOrgResult> {
	if (syncPaused) return { orgId, atriumOrgId: null, status: "pending" };
	try {
		return await ensureOrg(orgId);
	} catch (error) {
		await rememberOrgFailure(orgId, error);
		return readOrgResult(orgId);
	}
}

export async function retireAtriumOrgForTenant(orgId: string): Promise<EnsureAtriumOrgResult> {
	if (syncPaused) return { orgId, atriumOrgId: null, status: "delete_pending" };
	try {
		return await retireOrg(orgId);
	} catch (error) {
		await rememberOrgFailure(orgId, error, "delete_pending");
		return readOrgResult(orgId);
	}
}

export async function ensureAtriumMemberForTenant(
	orgId: string,
	authServiceId: string,
): Promise<void> {
	if (syncPaused) return;
	const userId = directoryUserId(authServiceId);
	if (!userId) return;
	try {
		await syncMember(orgId, userId, "add");
	} catch (error) {
		await rememberMemberFailure(orgId, userId, "add", error);
	}
}

export async function recordAtriumMemberRemoval(
	orgId: string,
	authServiceId: string,
): Promise<void> {
	if (syncPaused) return;
	const userId = directoryUserId(authServiceId);
	if (!userId) return;
	try {
		await syncMember(orgId, userId, "remove");
	} catch (error) {
		await rememberMemberFailure(orgId, userId, "remove", error);
	}
}

/** Atrium org id on a linked row, otherwise null. An unlinked or deleted tenant does not resolve. */
export async function resolveLinkedEnvSyncOrgId(atriumOrgId: string): Promise<string | null> {
	const id = directoryUserId(atriumOrgId);
	if (!id) return null;
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("atrium_org_link")
		.select(["org_id"])
		.where("atrium_org_id", "=", id)
		.where("status", "=", "linked")
		.executeTakeFirst();
	return row?.org_id ?? null;
}

/**
 * EnvSync membership of the Atrium token subject in the linked tenant.
 * The subject is the directory user id stored as `users.auth_service_id`.
 *
 * This reads the database on every call. It does not use the user cache:
 * that cache is held for five minutes, and a removed or deactivated member
 * must lose MCP access on the next request.
 */
export async function resolveAtriumMcpMembership(
	orgId: string,
	authServiceId: string,
): Promise<"active" | "inactive" | "absent"> {
	const org = directoryUserId(orgId);
	const id = directoryUserId(authServiceId);
	if (!org || !id) return "absent";
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("users")
		.select(["is_active"])
		.where("org_id", "=", org)
		.where("auth_service_id", "=", id)
		.execute();
	if (rows.length === 0) return "absent";
	if (rows.some(row => row.is_active === true)) return "active";
	return "inactive";
}

/**
 * Atrium org ids for tenants this directory user belongs to in EnvSync.
 * Tenants they are not a member of are omitted. This is the allow-list an
 * org selector uses. Atrium still renders the selector.
 */
export async function listSelectableAtriumOrgs(
	authServiceId: string,
): Promise<SelectableAtriumOrg[]> {
	const id = directoryUserId(authServiceId);
	if (!id) return [];
	const db = await DB.getInstance();
	const memberships = await db
		.selectFrom("users")
		.select(["org_id"])
		.where("auth_service_id", "=", id)
		.where("is_active", "=", true)
		.execute();
	const orgIds = [...new Set(memberships.map(row => row.org_id))];
	if (orgIds.length === 0) return [];
	const [links, orgs] = await Promise.all([
		db
			.selectFrom("atrium_org_link")
			.select(["org_id", "atrium_org_id", "status"])
			.where("org_id", "in", orgIds)
			.execute(),
		db.selectFrom("orgs").select(["id", "name", "slug"]).where("id", "in", orgIds).execute(),
	]);
	const orgById = new Map(orgs.map(org => [org.id, org]));
	const listed: SelectableAtriumOrg[] = [];
	for (const link of links) {
		if (link.status !== "linked" || !link.atrium_org_id) continue;
		const org = orgById.get(link.org_id);
		if (!org) continue;
		listed.push({
			orgId: org.id,
			atriumOrgId: link.atrium_org_id,
			name: org.name,
			slug: org.slug,
		});
	}
	listed.sort((a, b) => a.name.localeCompare(b.name) || a.orgId.localeCompare(b.orgId));
	return listed;
}

export async function retryAtriumOrgLinks(
	now = new Date(),
): Promise<{ orgs: number; members: number }> {
	if (syncPaused) return { orgs: 0, members: 0 };
	const db = await DB.getInstance();
	const orgs = await db
		.selectFrom("atrium_org_link")
		.select(["org_id", "status"])
		.where(eb =>
			eb.or([
				eb.and([
					eb("status", "in", ["pending", "failed", "delete_pending"]),
					eb.or([eb("next_attempt_at", "is", null), eb("next_attempt_at", "<=", now)]),
				]),
				eb.and([
					eb("status", "=", "linked"),
					eb("next_attempt_at", "is not", null),
					eb("next_attempt_at", "<=", now),
				]),
			]),
		)
		.orderBy("updated_at", "asc")
		.limit(RETRY_BATCH)
		.execute();
	for (const row of orgs) {
		if (row.status === "delete_pending") await retireAtriumOrgForTenant(row.org_id);
		else await ensureAtriumOrgForTenant(row.org_id);
	}
	const members = await db
		.selectFrom("atrium_org_member_link")
		.select(["org_id", "auth_service_id", "action"])
		.where("status", "in", ["pending", "failed"])
		.where(eb => eb.or([eb("next_attempt_at", "is", null), eb("next_attempt_at", "<=", now)]))
		.orderBy("updated_at", "asc")
		.limit(RETRY_BATCH)
		.execute();
	for (const row of members) {
		if (row.action === "remove") await recordAtriumMemberRemoval(row.org_id, row.auth_service_id);
		else await ensureAtriumMemberForTenant(row.org_id, row.auth_service_id);
	}
	return { orgs: orgs.length, members: members.length };
}

async function ensureOrg(orgId: string): Promise<EnsureAtriumOrgResult> {
	const db = await DB.getInstance();
	const org = await loadOrg(orgId);
	if (!org) return retireOrg(orgId);
	const row = await ensureLinkRow(orgId);
	if (row.status === "delete_pending" || row.status === "deleted") return toOrgResult(row);
	if (!atriumManagementConfigured()) {
		await markOrg(orgId, {
			status: "failed",
			lastError: "Atrium management client is not configured",
			failed: true,
		});
		return readOrgResult(orgId);
	}
	const found = row.atrium_org_id
		? await readAtriumOrg(row.atrium_org_id)
		: { kind: "missing" as const };
	if (found.kind === "error") {
		await markOrg(orgId, {
			status: row.atrium_org_id ? "linked" : "failed",
			lastError: found.detail,
			failed: true,
		});
		return readOrgResult(orgId);
	}
	let atrium: AtriumOrg | null = found.kind === "found" ? found.org : null;
	if (!atrium) {
		const stable = atriumSlugForEnvSyncOrg(orgId);
		const bySlug = await readAtriumOrg(stable);
		if (bySlug.kind === "found") atrium = bySlug.org;
		else if (bySlug.kind === "error") {
			await markOrg(orgId, {
				status: row.atrium_org_id ? "linked" : "failed",
				lastError: bySlug.detail,
				failed: true,
			});
			return readOrgResult(orgId);
		} else {
			const created = await createAtriumOrg(org, stable);
			if (!created.ok) {
				await markOrg(orgId, { status: "failed", lastError: created.detail, failed: true });
				return readOrgResult(orgId);
			}
			atrium = created.org;
		}
	}
	const saved = await saveAtriumId(orgId, atrium.id);
	if (!saved) return readOrgResult(orgId);
	const pushed = await pushProfile(atrium.id, org, atrium);
	if (!pushed.ok) {
		await markOrg(orgId, {
			status: "linked",
			atriumOrgId: atrium.id,
			lastError: pushed.detail,
			failed: true,
			pushedName: atrium.name,
			pushedSlug: atrium.slug,
		});
		return readOrgResult(orgId);
	}
	await markOrg(orgId, {
		status: "linked",
		atriumOrgId: atrium.id,
		lastError: null,
		failed: false,
		clearNext: true,
		pushedName: pushed.name,
		pushedSlug: pushed.slug,
	});
	return readOrgResult(orgId);
}

async function retireOrg(orgId: string): Promise<EnsureAtriumOrgResult> {
	const row = await ensureLinkRow(orgId);
	if (row.status === "deleted") return toOrgResult(row);
	await markOrg(orgId, { status: "delete_pending", failed: false });
	if (!row.atrium_org_id) {
		await markOrg(orgId, { status: "deleted", lastError: null, failed: false, clearNext: true });
		return readOrgResult(orgId);
	}
	if (!atriumManagementConfigured()) {
		await markOrg(orgId, {
			status: "delete_pending",
			lastError: "Atrium management client is not configured",
			failed: true,
		});
		return readOrgResult(orgId);
	}
	const current = await readAtriumOrg(row.atrium_org_id);
	if (current.kind === "missing") {
		await markOrg(orgId, { status: "deleted", lastError: null, failed: false, clearNext: true });
		return readOrgResult(orgId);
	}
	if (current.kind === "error") {
		await markOrg(orgId, { status: "delete_pending", lastError: current.detail, failed: true });
		return readOrgResult(orgId);
	}
	const removed = await atriumManagementCall("DELETE", orgPath(row.atrium_org_id));
	if (removed.ok) {
		await markOrg(orgId, { status: "deleted", lastError: null, failed: false, clearNext: true });
		return readOrgResult(orgId);
	}
	const missingRoute = removed.status === 404 || removed.status === 405;
	await markOrg(orgId, {
		status: "delete_pending",
		lastError: missingRoute
			? "Atrium management API has no organization deletion route"
			: removed.detail,
		failed: true,
	});
	return readOrgResult(orgId);
}

async function syncMember(
	orgId: string,
	authServiceId: string,
	action: "add" | "remove",
): Promise<void> {
	if (action === "add") {
		const role = await memberRole(orgId, authServiceId);
		await ensureMemberRow(orgId, authServiceId, "add", role ?? "member");
		if (!role) {
			await markMember(orgId, authServiceId, {
				status: "failed",
				action: "add",
				lastError: "membership was not found",
				failed: true,
			});
			return;
		}
		const org = await ensureAtriumOrgForTenant(orgId);
		if (org.status !== "linked" || !org.atriumOrgId) {
			await markMember(orgId, authServiceId, {
				status: "pending",
				action: "add",
				role,
				lastError: "Atrium organization is not linked yet",
				failed: true,
			});
			return;
		}
		const listed = await atriumManagementCall("GET", `${orgPath(org.atriumOrgId)}/members`);
		if (listed.ok && memberPresent(listed.body, authServiceId)) {
			await markMember(orgId, authServiceId, {
				status: "linked",
				action: "add",
				role,
				lastError: null,
				failed: false,
				clearNext: true,
			});
			return;
		}
		const added = await atriumManagementCall("POST", `${orgPath(org.atriumOrgId)}/members`, {
			user_id: authServiceId,
			role,
		});
		if (added.ok) {
			await markMember(orgId, authServiceId, {
				status: "linked",
				action: "add",
				role,
				lastError: null,
				failed: false,
				clearNext: true,
			});
			return;
		}
		const again = await atriumManagementCall("GET", `${orgPath(org.atriumOrgId)}/members`);
		if (again.ok && memberPresent(again.body, authServiceId)) {
			await markMember(orgId, authServiceId, {
				status: "linked",
				action: "add",
				role,
				lastError: null,
				failed: false,
				clearNext: true,
			});
			return;
		}
		await markMember(orgId, authServiceId, {
			status: "failed",
			action: "add",
			role,
			lastError: added.detail,
			failed: true,
		});
		return;
	}

	await ensureMemberRow(orgId, authServiceId, "remove", "member");
	const link = await loadLink(orgId);
	if (!link?.atrium_org_id || link.status === "deleted") {
		await markMember(orgId, authServiceId, {
			status: "unsupported",
			action: "remove",
			lastError: "member removal was recorded before an Atrium organization was linked",
			failed: false,
			clearNext: true,
		});
		return;
	}
	const removed = await atriumManagementCall(
		"DELETE",
		`${orgPath(link.atrium_org_id)}/members/${encodeURIComponent(authServiceId)}`,
	);
	if (removed.ok) {
		await markMember(orgId, authServiceId, {
			status: "linked",
			action: "remove",
			lastError: null,
			failed: false,
			clearNext: true,
		});
		return;
	}
	if (removed.status === 404 || removed.status === 405) {
		await markMember(orgId, authServiceId, {
			status: "unsupported",
			action: "remove",
			lastError: "Atrium management API has no member removal route",
			failed: false,
			clearNext: true,
		});
		return;
	}
	await markMember(orgId, authServiceId, {
		status: "failed",
		action: "remove",
		lastError: removed.detail,
		failed: true,
	});
}

async function createAtriumOrg(
	org: OrgProfile,
	stableSlug: string,
): Promise<{ ok: true; org: AtriumOrg } | { ok: false; detail: string }> {
	const logo = atriumLogo(org.logo_url);
	const body: { name: string; slug: string; logo_url?: string } = {
		name: atriumName(org.name),
		slug: stableSlug,
	};
	if (logo) body.logo_url = logo;
	const created = await atriumManagementCall("POST", "/api/orgs", body);
	const parsed = created.ok ? readOrgBody(created.body) : null;
	if (parsed) return { ok: true, org: parsed };
	if (created.status === 400 || created.status === 409) {
		const again = await readAtriumOrg(stableSlug);
		if (again.kind === "found") return { ok: true, org: again.org };
		return { ok: false, detail: again.kind === "error" ? again.detail : created.detail };
	}
	return { ok: false, detail: created.detail || "Atrium organization was not created" };
}

async function readAtriumOrg(
	idOrSlug: string,
): Promise<
	{ kind: "found"; org: AtriumOrg } | { kind: "missing" } | { kind: "error"; detail: string }
> {
	const response = await atriumManagementCall("GET", orgPath(idOrSlug));
	if (response.status === 404) return { kind: "missing" };
	if (!response.ok)
		return { kind: "error", detail: response.detail || "Atrium organization lookup failed" };
	const org = readOrgBody(response.body);
	if (!org) return { kind: "error", detail: "Atrium organization response had no id" };
	return { kind: "found", org };
}

async function pushProfile(
	atriumOrgId: string,
	org: OrgProfile,
	current: AtriumOrg,
): Promise<{ ok: true; name: string; slug: string } | { ok: false; detail: string }> {
	const name = atriumName(org.name);
	const slug = displaySlug(org.slug, current.slug);
	const patch: { name?: string; slug?: string } = {};
	if (name !== current.name) patch.name = name;
	if (slug !== current.slug) patch.slug = slug;
	if (!patch.name && !patch.slug) return { ok: true, name: current.name, slug: current.slug };
	const updated = await atriumManagementCall("PATCH", orgPath(atriumOrgId), patch);
	if (!updated.ok)
		return { ok: false, detail: updated.detail || "Atrium organization update failed" };
	const body = readOrgBody(updated.body);
	return { ok: true, name: body?.name ?? name, slug: body?.slug ?? slug };
}

async function loadOrg(orgId: string): Promise<OrgProfile | null> {
	const db = await DB.getInstance();
	const org = await db
		.selectFrom("orgs")
		.select(["id", "name", "slug", "logo_url"])
		.where("id", "=", orgId)
		.executeTakeFirst();
	if (!org) return null;
	return { id: org.id, name: org.name, slug: org.slug, logo_url: org.logo_url ?? null };
}

async function loadLink(orgId: string): Promise<LinkRow | null> {
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("atrium_org_link")
		.selectAll()
		.where("org_id", "=", orgId)
		.executeTakeFirst();
	return row ?? null;
}

async function ensureLinkRow(orgId: string): Promise<LinkRow> {
	const existing = await loadLink(orgId);
	if (existing) return existing;
	const db = await DB.getInstance();
	const now = new Date();
	try {
		await db
			.insertInto("atrium_org_link")
			.values({
				org_id: orgId,
				atrium_org_id: null,
				status: "pending",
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
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
	}
	const row = await loadLink(orgId);
	if (!row) throw new Error("Atrium org link row was not stored");
	return row;
}

async function saveAtriumId(orgId: string, atriumOrgId: string): Promise<boolean> {
	const db = await DB.getInstance();
	const now = new Date();
	try {
		await db
			.updateTable("atrium_org_link")
			.set({ atrium_org_id: atriumOrgId, updated_at: now })
			.where("org_id", "=", orgId)
			.execute();
		return true;
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
		await markOrg(orgId, {
			status: "failed",
			lastError: "Atrium organization is already linked to another tenant",
			failed: true,
		});
		return false;
	}
}

async function markOrg(
	orgId: string,
	patch: {
		status: AtriumOrgLinkStatus;
		atriumOrgId?: string;
		lastError?: string | null;
		failed: boolean;
		clearNext?: boolean;
		pushedName?: string;
		pushedSlug?: string;
	},
) {
	const db = await DB.getInstance();
	const current = await loadLink(orgId);
	const now = new Date();
	const attemptCount = (current?.attempt_count ?? 0) + (patch.failed ? 1 : 0);
	await db
		.updateTable("atrium_org_link")
		.set({
			status: patch.status,
			...(patch.atriumOrgId ? { atrium_org_id: patch.atriumOrgId } : {}),
			...(patch.lastError !== undefined
				? { last_error: patch.lastError ? sanitizeAtriumDetail(patch.lastError) : null }
				: {}),
			attempt_count: attemptCount,
			last_attempt_at: now,
			next_attempt_at: patch.clearNext
				? null
				: patch.failed
					? new Date(now.getTime() + backoffMs(attemptCount))
					: (current?.next_attempt_at ?? null),
			...(patch.pushedName !== undefined ? { pushed_name: patch.pushedName } : {}),
			...(patch.pushedSlug !== undefined ? { pushed_slug: patch.pushedSlug } : {}),
			updated_at: now,
		})
		.where("org_id", "=", orgId)
		.execute();
}

async function readOrgResult(orgId: string): Promise<EnsureAtriumOrgResult> {
	const row = await loadLink(orgId);
	if (!row) return { orgId, atriumOrgId: null, status: "failed" };
	return toOrgResult(row);
}

function toOrgResult(row: LinkRow): EnsureAtriumOrgResult {
	return { orgId: row.org_id, atriumOrgId: row.atrium_org_id, status: row.status };
}

async function rememberOrgFailure(
	orgId: string,
	error: unknown,
	status: AtriumOrgLinkStatus = "failed",
) {
	try {
		await ensureLinkRow(orgId);
		await markOrg(orgId, { status, lastError: errorDetail(error), failed: true });
	} catch {
		// A link-table failure must not break the EnvSync change that called in.
	}
}

async function memberRole(
	orgId: string,
	authServiceId: string,
): Promise<"admin" | "member" | null> {
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("users")
		.innerJoin("org_role", "org_role.id", "users.role_id")
		.select(["org_role.is_admin", "org_role.is_master", "users.is_active"])
		.where("users.org_id", "=", orgId)
		.where("users.auth_service_id", "=", authServiceId)
		.executeTakeFirst();
	if (!row || row.is_active === false) return null;
	return row.is_admin || row.is_master ? "admin" : "member";
}

async function ensureMemberRow(
	orgId: string,
	authServiceId: string,
	action: "add" | "remove",
	role: "admin" | "member",
): Promise<MemberRow> {
	const db = await DB.getInstance();
	const existing = await db
		.selectFrom("atrium_org_member_link")
		.selectAll()
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.executeTakeFirst();
	if (existing) return existing;
	const now = new Date();
	try {
		await db
			.insertInto("atrium_org_member_link")
			.values({
				org_id: orgId,
				auth_service_id: authServiceId,
				action,
				status: "pending",
				role,
				attempt_count: 0,
				last_error: null,
				last_attempt_at: null,
				next_attempt_at: null,
				created_at: now,
				updated_at: now,
			})
			.execute();
	} catch (error) {
		if (!isUniqueViolation(error)) throw error;
	}
	const row = await db
		.selectFrom("atrium_org_member_link")
		.selectAll()
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.executeTakeFirst();
	if (!row) throw new Error("Atrium member link row was not stored");
	return row;
}

async function markMember(
	orgId: string,
	authServiceId: string,
	patch: {
		status: MemberRow["status"];
		action: MemberRow["action"];
		role?: "admin" | "member";
		lastError: string | null;
		failed: boolean;
		clearNext?: boolean;
	},
) {
	const db = await DB.getInstance();
	const current = await db
		.selectFrom("atrium_org_member_link")
		.select(["attempt_count", "next_attempt_at"])
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.executeTakeFirst();
	const now = new Date();
	const attemptCount = (current?.attempt_count ?? 0) + (patch.failed ? 1 : 0);
	await db
		.updateTable("atrium_org_member_link")
		.set({
			status: patch.status,
			action: patch.action,
			...(patch.role ? { role: patch.role } : {}),
			last_error: patch.lastError ? sanitizeAtriumDetail(patch.lastError) : null,
			attempt_count: attemptCount,
			last_attempt_at: now,
			next_attempt_at: patch.clearNext
				? null
				: patch.failed
					? new Date(now.getTime() + backoffMs(attemptCount))
					: (current?.next_attempt_at ?? null),
			updated_at: now,
		})
		.where("org_id", "=", orgId)
		.where("auth_service_id", "=", authServiceId)
		.execute();
}

async function rememberMemberFailure(
	orgId: string,
	authServiceId: string,
	action: "add" | "remove",
	error: unknown,
) {
	try {
		await ensureMemberRow(orgId, authServiceId, action, "member");
		await markMember(orgId, authServiceId, {
			status: "failed",
			action,
			lastError: errorDetail(error),
			failed: true,
		});
	} catch {
		// Membership sync must not break the EnvSync membership change.
	}
}

function memberPresent(body: unknown, authServiceId: string): boolean {
	if (!Array.isArray(body)) return false;
	return body.some(item => {
		if (!item || typeof item !== "object") return false;
		return (item as { user_id?: unknown }).user_id === authServiceId;
	});
}

function readOrgBody(body: unknown): AtriumOrg | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const record = body as { id?: unknown; name?: unknown; slug?: unknown };
	if (typeof record.id !== "string" || !directoryUserId(record.id)) return null;
	const name = typeof record.name === "string" ? record.name : "";
	const slug = typeof record.slug === "string" ? record.slug : "";
	return { id: record.id, name, slug };
}

function orgPath(idOrSlug: string): string {
	return `/api/orgs/${encodeURIComponent(idOrSlug)}`;
}

function directoryUserId(value: string): string | null {
	const id = value.trim();
	if (!/^[A-Za-z0-9_.:@-]{1,128}$/.test(id)) return null;
	return id;
}

function atriumSlugOk(slug: string): boolean {
	if (slug.length < 1 || slug.length > 64) return false;
	for (let index = 0; index < slug.length; index += 1) {
		const char = slug[index];
		if (/[a-z0-9]/.test(char)) continue;
		if (char === "-" && index > 0) continue;
		return false;
	}
	return true;
}

function displaySlug(envSlug: string, fallback: string): string {
	const slug = envSlug.trim().toLowerCase();
	return atriumSlugOk(slug) ? slug : fallback;
}

function atriumName(name: string): string {
	const cleaned = name
		.replace(/[\u0000-\u001f\u007f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return cleaned.slice(0, 200) || "Organization";
}

function atriumLogo(raw: string | null): string | null {
	if (!raw) return null;
	if (raw.length > 2048) return null;
	try {
		const url = new URL(raw);
		if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password)
			return null;
		return raw;
	} catch {
		return null;
	}
}

function backoffMs(attemptCount: number): number {
	const shift = Math.min(Math.max(attemptCount, 1), 8);
	return Math.min(BACKOFF_BASE_MS * 2 ** (shift - 1), BACKOFF_CAP_MS);
}

function errorDetail(error: unknown): string {
	const message = error instanceof Error ? error.message : "Atrium organization sync failed";
	return sanitizeAtriumDetail(message);
}

export type AtriumBackfillOrgAction =
	| "create_atrium_org"
	| "link_by_slug"
	| "already_linked"
	| "update_profile"
	| "skip"
	| "conflict"
	| "failure";

export type AtriumBackfillMemberAction = "add" | "already_linked" | "sync_local";

export type AtriumTenantBackfillPlan = {
	orgId: string;
	action: AtriumBackfillOrgAction;
	/** Fixed or sanitized text. Safe to log. */
	detail: string;
	activeAuthServiceIds: string[];
	memberSkips: { noAtriumUser: number; inactive: number; orgBlocked: number };
	members: Array<{ authServiceId: string; action: AtriumBackfillMemberAction }>;
	/** Set when the member list could not be read. Members are not planned. */
	memberFailure: string | null;
};

/**
 * Read-only preview of `ensureAtriumOrgForTenant` and `ensureAtriumMemberForTenant`.
 * Selects from EnvSync and GETs Atrium. It does not insert link rows and does not
 * POST, PATCH, or DELETE an organization or a membership.
 */
export async function planAtriumTenantBackfill(orgId: string): Promise<AtriumTenantBackfillPlan> {
	const people = await loadBackfillPeople(orgId);
	const org = await loadOrg(orgId);
	if (!org) {
		return blockedPlan(orgId, "skip", "tenant was not found", people);
	}
	const row = await loadLink(orgId);
	if (row && (row.status === "delete_pending" || row.status === "deleted")) {
		return blockedPlan(orgId, "skip", "tenant link is retiring", people);
	}
	if (!atriumManagementConfigured()) {
		return blockedPlan(orgId, "failure", "Atrium management client is not configured", people);
	}

	let atrium: AtriumOrg | null = null;
	if (row?.atrium_org_id) {
		const found = await readAtriumOrg(row.atrium_org_id);
		if (found.kind === "error") return blockedPlan(orgId, "failure", found.detail, people);
		if (found.kind === "found") atrium = found.org;
	}
	if (!atrium) {
		const bySlug = await readAtriumOrg(atriumSlugForEnvSyncOrg(orgId));
		if (bySlug.kind === "error") return blockedPlan(orgId, "failure", bySlug.detail, people);
		if (bySlug.kind === "found") atrium = bySlug.org;
	}
	if (atrium) {
		const owner = await atriumOrgOwner(atrium.id);
		if (owner && owner !== orgId) {
			return blockedPlan(
				orgId,
				"conflict",
				"Atrium organization is already linked to another tenant",
				people,
			);
		}
	}

	const action = decideBackfillOrgAction(row, atrium, org);
	if (action === "create_atrium_org") {
		return {
			orgId,
			action,
			detail: "",
			activeAuthServiceIds: people.activeIds,
			memberSkips: { noAtriumUser: people.noAtriumUser, inactive: people.inactive, orgBlocked: 0 },
			members: people.activeIds.map(authServiceId => ({ authServiceId, action: "add" as const })),
			memberFailure: null,
		};
	}
	if (!atrium) return blockedPlan(orgId, "failure", "Atrium organization was not found", people);

	const listed = await atriumManagementCall("GET", `${orgPath(atrium.id)}/members`);
	if (!listed.ok) {
		return {
			orgId,
			action,
			detail: "",
			activeAuthServiceIds: people.activeIds,
			memberSkips: { noAtriumUser: people.noAtriumUser, inactive: people.inactive, orgBlocked: 0 },
			members: [],
			memberFailure: listed.detail || "Atrium member list failed",
		};
	}
	const local = await loadMemberLinkStates(orgId);
	return {
		orgId,
		action,
		detail: "",
		activeAuthServiceIds: people.activeIds,
		memberSkips: { noAtriumUser: people.noAtriumUser, inactive: people.inactive, orgBlocked: 0 },
		members: people.activeIds.map(authServiceId => ({
			authServiceId,
			action: classifyBackfillMember(authServiceId, listed.body, local),
		})),
		memberFailure: null,
	};
}

function blockedPlan(
	orgId: string,
	action: "skip" | "conflict" | "failure",
	detail: string,
	people: BackfillPeople,
): AtriumTenantBackfillPlan {
	return {
		orgId,
		action,
		detail,
		activeAuthServiceIds: people.activeIds,
		memberSkips: {
			noAtriumUser: people.noAtriumUser,
			inactive: people.inactive,
			orgBlocked: people.activeIds.length,
		},
		members: [],
		memberFailure: null,
	};
}

function decideBackfillOrgAction(
	row: LinkRow | null,
	atrium: AtriumOrg | null,
	org: OrgProfile,
): AtriumBackfillOrgAction {
	if (!atrium) return "create_atrium_org";
	if (row && linkIsClean(row, atrium.id) && atriumProfileMatches(org, atrium)) return "already_linked";
	if (!row?.atrium_org_id || row.atrium_org_id !== atrium.id) return "link_by_slug";
	return "update_profile";
}

function linkIsClean(row: LinkRow, atriumOrgId: string): boolean {
	return (
		row.status === "linked" &&
		row.atrium_org_id === atriumOrgId &&
		!row.last_error &&
		row.next_attempt_at == null
	);
}

function atriumProfileMatches(org: OrgProfile, atrium: AtriumOrg): boolean {
	return atriumName(org.name) === atrium.name && displaySlug(org.slug, atrium.slug) === atrium.slug;
}

type BackfillPeople = { noAtriumUser: number; inactive: number; activeIds: string[] };

async function loadBackfillPeople(orgId: string): Promise<BackfillPeople> {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("users")
		.select(["auth_service_id", "is_active"])
		.where("org_id", "=", orgId)
		.execute();
	const active = new Map<string, boolean>();
	let noAtriumUser = 0;
	for (const row of rows) {
		const stored = row.auth_service_id ?? "";
		const id = stored ? directoryUserId(stored) : null;
		if (!id || id !== stored) {
			noAtriumUser += 1;
			continue;
		}
		if (row.is_active === true) active.set(id, true);
		else if (!active.has(id)) active.set(id, false);
	}
	const activeIds: string[] = [];
	let inactive = 0;
	for (const [id, isActive] of active) {
		if (isActive) activeIds.push(id);
		else inactive += 1;
	}
	activeIds.sort();
	return { noAtriumUser, inactive, activeIds };
}

async function atriumOrgOwner(atriumOrgId: string): Promise<string | null> {
	const db = await DB.getInstance();
	const row = await db
		.selectFrom("atrium_org_link")
		.select(["org_id"])
		.where("atrium_org_id", "=", atriumOrgId)
		.executeTakeFirst();
	return row?.org_id ?? null;
}

async function loadMemberLinkStates(orgId: string) {
	const db = await DB.getInstance();
	const rows = await db
		.selectFrom("atrium_org_member_link")
		.select(["auth_service_id", "status", "action"])
		.where("org_id", "=", orgId)
		.execute();
	return new Map(rows.map(row => [row.auth_service_id, row]));
}

function classifyBackfillMember(
	authServiceId: string,
	body: unknown,
	local: Map<string, { status: string; action: string }>,
): AtriumBackfillMemberAction {
	const row = local.get(authServiceId);
	if (!memberPresent(body, authServiceId)) return "add";
	if (row?.status === "linked" && row.action === "add") return "already_linked";
	return "sync_local";
}
