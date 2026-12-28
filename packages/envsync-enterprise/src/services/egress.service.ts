import { ForbiddenError, ValidationError } from "envsync-api/ports/errors";

/**
 * Org egress allowlist for dynamic-secret and rotation dials.
 *
 * A dial runs only when the target host is on the dialing organization's
 * allowlist. Cloud-metadata, link-local, loopback, and 0.0.0.0/8 hosts are
 * refused before connect and can never be added, so an allowlist row is never
 * a way onto the instance metadata service or the API host itself. Adding a
 * host is a step-up action: JWT `elevated_until` or a live
 * `step_up_elevation` row (the same grant that unlocks Agent Vault).
 *
 * The database and the step-up URL are imported lazily so the engine modules
 * can depend on this file without pulling the API runtime in at import time.
 */

async function getDb() {
	const { DB } = await import("envsync-api/ports/db");
	return DB.getInstance();
}

/** Identity allowed to change the allowlist. Writes need live step-up. */
export interface EgressCaller {
	orgId: string;
	/** Set when the caller's token carries a live `elevated_until` claim. */
	elevatedUntil?: Date | null;
}

/** Hostnames that only ever name a cloud metadata endpoint. */
const METADATA_HOSTS = new Set([
	"metadata",
	"metadata.google",
	"metadata.google.internal",
	"metadata.internal",
]);

/**
 * Normalize a host for matching: lowercase, no port, no IPv6 brackets, no
 * trailing dot. Rejects anything that is not a plain hostname or IP literal.
 */
export function normalizeEgressHost(raw: unknown): string {
	let host = typeof raw === "string" ? raw.trim().toLowerCase() : "";
	if (!host) {
		throw new ValidationError("host is required.", "EGRESS_HOST_INVALID");
	}
	if (host.startsWith("[")) {
		const end = host.indexOf("]");
		if (end === -1) throw new ValidationError("host must be a hostname.", "EGRESS_HOST_INVALID");
		const rest = host.slice(end + 1);
		if (rest && !/^:\d+$/.test(rest)) {
			throw new ValidationError("host must be a hostname.", "EGRESS_HOST_INVALID");
		}
		host = host.slice(1, end);
	} else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(host)) {
		host = host.replace(/:\d+$/, "");
	} else if (/^[a-z0-9._-]+:\d+$/.test(host)) {
		host = host.replace(/:\d+$/, "");
	}
	host = host.replace(/\.$/, "");
	if (!host || host.length > 253 || /[\s/\\@:%]/.test(host)) {
		throw new ValidationError("host must be a hostname.", "EGRESS_HOST_INVALID");
	}
	// Bun dials "127.1" and the decimal form "2130706433" as 127.0.0.1, and
	// net.isIP does not classify either string as an address. Only a canonical
	// dotted quad, or a name that contains a letter, is a host. Underscores
	// stay so an existing label such as db_primary still matches. IPv6 still
	// fails closed on the colon check above.
	if (!isCanonicalIpv4(host) && !/[a-z]/.test(host)) {
		throw new ValidationError("host must be a hostname.", "EGRESS_HOST_INVALID");
	}
	return host;
}

function isCanonicalIpv4(value: string): boolean {
	const parts = value.split(".");
	if (parts.length !== 4) return false;
	for (const part of parts) {
		if (!/^(0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) return false;
	}
	return true;
}

function ipv4Number(value: string): number | null {
	const parts = value.split(".");
	if (parts.length !== 4) return null;
	let out = 0;
	for (const part of parts) {
		if (!/^\d{1,3}$/.test(part)) return null;
		const octet = Number(part);
		if (octet > 255) return null;
		out = (out << 8) | octet;
	}
	return out >>> 0;
}

function isLoopbackHost(host: string): boolean {
	if (host === "localhost" || host.endsWith(".localhost")) return true;
	const v4 = ipv4Number(host);
	if (v4 !== null) {
		const top = v4 >>> 24;
		// 127.0.0.0/8 and 0.0.0.0/8 ("this network"). RFC1918 stays dialable.
		return top === 127 || top === 0;
	}
	if (host.includes(":")) {
		// ::1 and IPv4-mapped or -compatible loopback.
		return host === "::1" || host === "0:0:0:0:0:0:0:1" || /(^|:)ffff:127\./.test(host) || /^0:0:0:0:0:0:127\./.test(host);
	}
	return false;
}

function isMetadataHost(host: string): boolean {
	if (METADATA_HOSTS.has(host)) return true;
	const v4 = ipv4Number(host);
	if (v4 !== null) {
		// 169.254.0.0/16 link-local (169.254.169.254 is the cloud IMDS).
		return (v4 >>> 16) === 0xa9fe;
	}
	if (host.includes(":")) {
		// fe80::/10 link-local.
		return /^fe[89ab]/.test(host);
	}
	return false;
}

/** True for hosts no org can dial: cloud metadata, loopback, and 0.0.0.0/8. */
export function isBlockedEgressHost(host: string): boolean {
	return isMetadataHost(host) || isLoopbackHost(host);
}

function requireElevated(caller: EgressCaller): Promise<void> {
	if (caller?.elevatedUntil && caller.elevatedUntil.getTime() > Date.now()) return Promise.resolve();
	return import("envsync-api/ports/helpers").then(({ stepUpAuthorizeUrl }) => {
		const error = new ForbiddenError("Step-up authentication is required.", "STEP_UP_REQUIRED") as
			ForbiddenError & { authorize_url?: string };
		error.authorize_url = stepUpAuthorizeUrl();
		throw error;
	});
}

/**
 * Engine-level defense in depth. A missing org is refused here, before
 * connect. Callers dial the returned host, which is the normalized form the
 * allowlist was checked against.
 */
export async function assertEngineDialAllowed(orgId: string | undefined, rawHost: unknown): Promise<string> {
	if (typeof orgId !== "string" || orgId.length === 0) {
		throw new ForbiddenError("Egress to this host is not allowed.", "EGRESS_HOST_BLOCKED");
	}
	return EgressAllowlistService.assertDialAllowed(orgId, rawHost);
}

export class EgressAllowlistService {
	/**
	 * Throws before any connect when this org may not dial the host. The
	 * host is returned normalized so callers dial exactly what was checked.
	 */
	public static async assertDialAllowed(orgId: string, rawHost: unknown): Promise<string> {
		const host = normalizeEgressHost(rawHost);
		if (isBlockedEgressHost(host)) {
			throw new ForbiddenError(`Egress to ${host} is not allowed.`, "EGRESS_HOST_BLOCKED");
		}
		const db = await getDb();
		const row = await db
			.selectFrom("org_egress_allowlist")
			.select("id")
			.where("org_id", "=", orgId)
			.where("host", "=", host)
			.executeTakeFirst();
		if (!row) {
			throw new ForbiddenError(
				`The host ${host} is not on the organization egress allowlist.`,
				"EGRESS_HOST_BLOCKED",
			);
		}
		return host;
	}

	public static async listHosts(orgId: string) {
		const db = await getDb();
		const rows = await db
			.selectFrom("org_egress_allowlist")
			.select(["id", "host", "created_by", "created_at"])
			.where("org_id", "=", orgId)
			.orderBy("host", "asc")
			.execute();
		return rows;
	}

	/**
	 * Allowlist a host for future dials. Requires live step-up (JWT claim or
	 * `step_up_elevation`). Metadata and loopback hosts are refused outright.
	 */
	public static async addHost(caller: EgressCaller, rawHost: string, createdBy?: string) {
		await requireElevated(caller);
		const host = normalizeEgressHost(rawHost);
		if (isBlockedEgressHost(host)) {
			throw new ValidationError(`Egress to ${host} is not allowed.`, "EGRESS_HOST_BLOCKED");
		}
		const db = await getDb();
		const row = await db
			.insertInto("org_egress_allowlist")
			.values({
				org_id: caller.orgId,
				host,
				created_by: createdBy ?? null,
				created_at: new Date(),
				updated_at: new Date(),
			} as any)
			.onConflict(oc => oc.columns(["org_id", "host"]).doNothing())
			.returningAll()
			.executeTakeFirst();
		const existing = row ?? (await db
			.selectFrom("org_egress_allowlist")
			.select(["id", "host"])
			.where("org_id", "=", caller.orgId)
			.where("host", "=", host)
			.executeTakeFirstOrThrow());
		return { id: existing.id, host };
	}

	public static async removeHost(orgId: string, hostId: string) {
		const db = await getDb();
		const deleted = await db
			.deleteFrom("org_egress_allowlist")
			.where("org_id", "=", orgId)
			.where("id", "=", hostId)
			.returningAll()
			.executeTakeFirst();
		return { id: hostId, removed: Boolean(deleted) };
	}

	/**
	 * Grandfather a host that is already stored on an engine or a rotation
	 * policy. Used by the egress migration and by tests that replay it; new
	 * hosts always go through {@link addHost} with step-up.
	 */
	public static async grandfatherHost(orgId: string, rawHost: string) {
		const host = normalizeEgressHost(rawHost);
		const db = await getDb();
		await db
			.insertInto("org_egress_allowlist")
			.values({
				org_id: orgId,
				host,
				created_by: "migration",
				created_at: new Date(),
				updated_at: new Date(),
			} as any)
			.onConflict(oc => oc.columns(["org_id", "host"]).doNothing())
			.execute();
		return { host };
	}
}
