import { createHash, createPublicKey, randomBytes, randomUUID, verify as cryptoVerify } from "node:crypto";

import type { Selectable } from "kysely";

import { DB } from "@/libs/db";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import infoLogs, { LogTypes } from "@/libs/logger";
import { AuditLogService } from "@/services/audit_log.service";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import type {
	MachineIdentity,
	MachineIdentityAuditAction,
	MachineIdentityAuditDecision,
	MachineIdentityKind,
	MachineIdentityPolicyAction,
} from "@/types/db";

export const MACHINE_TOKEN_PREFIX = "miv1";
const DEFAULT_TOKEN_LIFETIME_SECONDS = 900;
const MIN_TOKEN_LIFETIME_SECONDS = 60;
const MAX_TOKEN_LIFETIME_SECONDS = 3600;
const DEVICE_PROOF_FRESHNESS_SECONDS = 120;

export type MachineIdentityRow = Selectable<MachineIdentity>;

/** Everything a machine identity may safely expose; token material is never included. */
export type SanitizedMachineIdentity = Omit<
	MachineIdentityRow,
	"token_hash" | "device_key" | "device_key_hash"
>;

export type MachineIdentityCreateInput = {
	name: string;
	kind: MachineIdentityKind;
	/** Device public key: SPKI base64 or PEM (public keys only; private keys are rejected). */
	device_key: string;
	lifetime_seconds?: number;
};

export type DeviceProof = {
	method: string;
	/** URL path plus search, exactly as the request carries it. */
	path: string;
	/** Raw request body exactly as sent; "" for a bodiless request. */
	body?: string;
	deviceProof: string;
	deviceTimestamp: number | string;
};

export function sha256Hex(value: string) {
	return createHash("sha256").update(value).digest("hex");
}

/** Genesis previous hash for the first entry of the machine audit chain. */
export const MACHINE_AUDIT_GENESIS_HASH = "0".repeat(64);

/** The audited fields a chain hash covers. Never any secret material. */
export type MachineAuditHashFields = {
	id: string;
	org_id: string;
	identity_id: string | null;
	client_id: string;
	project_id: string;
	env_id: string;
	path: string;
	action: string;
	decision: string;
	reason: string;
	previous_hash?: string | null;
	entry_hash?: string | null;
};

/**
 * Chain hash for one machine identity audit row. The input is exactly the
 * ids, path, action, decision, reason, and the previous hash, mirroring the
 * AuditLogService pattern:
 * hash = SHA256(previous_hash + id + org_id + identity_id + client_id + project_id + env_id + path + action + decision + reason)
 */
export function computeMachineAuditEntryHash(
	previousHash: string,
	entry: MachineAuditHashFields,
): string {
	const data = previousHash +
		entry.id +
		entry.org_id +
		(entry.identity_id ?? "") +
		entry.client_id +
		entry.project_id +
		entry.env_id +
		entry.path +
		entry.action +
		entry.decision +
		entry.reason;
	return createHash("sha256").update(data).digest("hex");
}

/**
 * Verify one org's audit chain by following the hash links from the genesis
 * hash. Every hashed row must carry the previous row's entry hash and its own
 * recomputed hash, so a tampered row — any changed id, path, action, decision,
 * or reason — fails. Rows written before the chain existed have no entry hash
 * and are not part of it.
 */
export function verifyMachineAuditChain(rows: MachineAuditHashFields[]): boolean {
	const byPrevious = new Map<string, MachineAuditHashFields>();
	for (const row of rows) {
		if (!row.entry_hash) continue;
		const previous = row.previous_hash || MACHINE_AUDIT_GENESIS_HASH;
		// Two rows claiming the same previous hash is a forked chain.
		if (byPrevious.has(previous)) return false;
		byPrevious.set(previous, row);
	}
	let previous = MACHINE_AUDIT_GENESIS_HASH;
	let walked = 0;
	for (;;) {
		const row = byPrevious.get(previous);
		if (!row) break;
		if (computeMachineAuditEntryHash(previous, row) !== row.entry_hash) return false;
		walked++;
		previous = row.entry_hash as string;
	}
	// Anything not reachable from genesis is an inserted or spliced row.
	return walked === byPrevious.size;
}

/**
 * Step-up is required for identity lifecycle and policy mutations. Mirrors
 * assertElevated in access-tree.service.ts so the controller maps it to the
 * same 403 STEP_UP_REQUIRED + authorize_url response.
 */
export function assertStepUp(caller: TokenVaultCaller) {
	if (caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now()) return;
	throw new ForbiddenError("Step-up authentication is required.", "STEP_UP_REQUIRED");
}

export function normalizePathPrefix(input: string): string {
	let path = (input || "/").trim();
	if (!path.startsWith("/")) path = `/${path}`;
	path = path.replace(/\/{2,}/g, "/");
	if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
	return path;
}

const MAX_POLICY_PATH_LENGTH = 500;

/**
 * Canonical path for policy and machine integration matching. `.` and `..`
 * are resolved. A path that escapes the root, or that contains `%`, `\`, or
 * NUL, is rejected so an encoded dot-segment cannot widen a prefix. Device
 * proofs keep using normalizePathPrefix; this helper is only for grants.
 */
export function canonicalizePath(input: string): string | null {
	const raw = (input || "/").trim();
	if (!raw || raw.length > MAX_POLICY_PATH_LENGTH) return null;
	if (/[\u0000\\%]/.test(raw)) return null;
	const path = raw.startsWith("/") ? raw : `/${raw}`;
	const resolved: string[] = [];
	for (const segment of path.split("/")) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (resolved.length === 0) return null;
			resolved.pop();
			continue;
		}
		resolved.push(segment);
	}
	return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
}

/**
 * Segment-boundary prefix match on canonical paths. A policy on /a/b allows
 * /a/b and /a/b/c, never the sibling /a/c or the near-miss /a/bc. `/a/b/../c`
 * is `/a/c` and does not match `/a/b`. A root policy "/" matches every valid
 * path. An invalid path matches nothing.
 */
export function pathMatchesPrefix(prefix: string, path: string): boolean {
	const policy = canonicalizePath(prefix);
	const target = canonicalizePath(path);
	if (!policy || !target) return false;
	if (policy === "/") return true;
	return target === policy || target.startsWith(`${policy}/`);
}

/**
 * Machine integration match. A null prefix is not a catch-all: it covers only
 * a request for `/`. A stored prefix uses the same segment-boundary rules as a
 * policy, so `/s` does not cover `/service`.
 */
export function integrationCoversPath(prefix: string | null | undefined, requestPath: string): boolean {
	const target = canonicalizePath(requestPath);
	if (!target) return false;
	if (!prefix) return target === "/";
	return pathMatchesPrefix(prefix, target);
}

export function sanitizeIdentity(row: MachineIdentityRow): SanitizedMachineIdentity {
	const { token_hash: _tokenHash, device_key: _deviceKey, device_key_hash: _deviceKeyHash, ...safe } = row;
	return safe;
}

type NormalizedDeviceKey = {
	spki: string;
	hash: string;
	hint: string;
};

export function normalizeDeviceKey(input: string): NormalizedDeviceKey {
	const trimmed = (input || "").trim();
	if (!trimmed) throw new ValidationError("device_key is required.", "MACHINE_IDENTITY_DEVICE_KEY_MISSING");
	if (/PRIVATE KEY/.test(trimmed)) {
		throw new ValidationError("device_key must be a public key.", "MACHINE_IDENTITY_DEVICE_KEY_PRIVATE");
	}
	const b64 = trimmed
		.replace(/-----BEGIN [A-Z ]+-----/g, "")
		.replace(/-----END [A-Z ]+-----/g, "")
		.replace(/\s+/g, "");
	const der = Buffer.from(b64, "base64");
	if (der.length < 16) {
		throw new ValidationError("device_key is not a valid public key.", "MACHINE_IDENTITY_DEVICE_KEY_INVALID");
	}
	try {
		createPublicKey({ key: der, format: "der", type: "spki" });
	} catch {
		throw new ValidationError("device_key is not a valid public key.", "MACHINE_IDENTITY_DEVICE_KEY_INVALID");
	}
	const hash = sha256Hex(der.toString("base64"));
	return { spki: der.toString("base64"), hash, hint: hash.slice(0, 8) };
}

function verifyDeviceSignature(spkiB64: string, payload: string, signatureB64: string): boolean {
	try {
		const key = createPublicKey({ key: Buffer.from(spkiB64, "base64"), format: "der", type: "spki" });
		const algorithm =
			key.asymmetricKeyType === "ed25519" || key.asymmetricKeyType === "ed448" ? null : "sha256";
		return cryptoVerify(
			algorithm,
			Buffer.from(payload, "utf8"),
			key,
			Buffer.from(signatureB64, "base64"),
		);
	} catch {
		return false;
	}
}

function parseDeviceTimestamp(value: number | string): number {
	const raw = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(raw) || raw <= 0) {
		throw new ForbiddenError("Device proof timestamp is invalid.", "DEVICE_PROOF_STALE");
	}
	// Accept unix seconds or milliseconds.
	return raw > 1e12 ? raw : raw * 1000;
}

function deviceProofDenyReason(code: string | undefined): string {
	if (code === "DEVICE_PROOF_REQUIRED") return "device_proof_required";
	if (code === "DEVICE_PROOF_STALE") return "device_proof_stale";
	if (code === "DEVICE_KEY_MISMATCH") return "device_key_mismatch";
	return "device_proof_invalid";
}

/**
 * Exact signed payload for a device proof: the timestamp, the method, the URL
 * path plus search, and the sha256 of the raw body. Shared with tests and the
 * HTTP layer. There is no server nonce: the proof binds exactly what the
 * caller intends to send, so a changed host, path, query, or any body byte
 * breaks the signature.
 */
export function deviceProofPayload(
	timestamp: number | string,
	method: string,
	path: string,
	body = "",
): string {
	return `${timestamp}\n${method.toUpperCase()}\n${normalizePathPrefix(path)}\n${sha256Hex(body)}`;
}

export class MachineIdentityService {
	public static create = async (
		caller: TokenVaultCaller,
		input: MachineIdentityCreateInput,
	): Promise<{ identity: SanitizedMachineIdentity; token: string; client_id: string; expires_at: Date }> => {
		assertStepUp(caller);
		const name = (input.name || "").trim();
		if (!name || name.length > 200) {
			throw new ValidationError("name is required and must be at most 200 characters.", "MACHINE_IDENTITY_NAME_INVALID");
		}
		if (input.kind !== "agent" && input.kind !== "ci") {
			throw new ValidationError("kind must be 'agent' or 'ci'.", "MACHINE_IDENTITY_KIND_INVALID");
		}
		const deviceKey = normalizeDeviceKey(input.device_key);
		const lifetime = MachineIdentityService.resolveLifetime(input.lifetime_seconds);

		const clientId = randomUUID();
		const token = `${MACHINE_TOKEN_PREFIX}.${clientId}.${randomBytes(32).toString("base64url")}`;
		const tokenHash = sha256Hex(token);
		const expiresAt = new Date(Date.now() + lifetime * 1000);
		const now = new Date();
		const id = randomUUID();

		const db = await DB.getInstance();
		const row = await db
			.insertInto("machine_identity")
			.values({
				id,
				org_id: caller.orgId,
				name,
				kind: input.kind,
				client_id: clientId,
				device_key: deviceKey.spki,
				device_key_hash: deviceKey.hash,
				device_key_hint: deviceKey.hint,
				token_hash: tokenHash,
				token_expires_at: expiresAt,
				token_lifetime_seconds: lifetime,
				credential: "token",
				access_name: "",
				status: "active",
				revoked_at: null,
				revoked_by: null,
				created_by: caller.userId,
				created_at: now,
				updated_at: now,
			})
			.returningAll()
			.executeTakeFirstOrThrow();

		await MachineIdentityService.writeAudit({
			org_id: caller.orgId,
			identity_id: id,
			client_id: clientId,
			action: "machine_identity_created",
			decision: "allow",
			reason: "created_by_admin",
		});
		await AuditLogService.notifyAuditSystem({
			action: "machine_identity_created",
			org_id: caller.orgId,
			user_id: caller.userId,
			details: { identity_id: id, client_id: clientId, name, kind: input.kind, lifetime_seconds: lifetime },
			message: `Machine identity ${name} created`,
		}).catch(() => {
			// The audit row is already in the database; a failed external notify
			// is logged as a static line, so no secret, token, or client id can leak.
			infoLogs("machine identity audit notify failed", LogTypes.ERROR, "MachineIdentityService");
		});

		return { identity: sanitizeIdentity(row), token, client_id: clientId, expires_at: expiresAt };
	};

	public static list = async (caller: TokenVaultCaller): Promise<SanitizedMachineIdentity[]> => {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.orderBy("created_at", "desc")
			.execute();
		return rows.map(sanitizeIdentity);
	};

	public static get = async (caller: TokenVaultCaller, id: string): Promise<SanitizedMachineIdentity> => {
		const row = await MachineIdentityService.findRow(caller, id);
		return sanitizeIdentity(row);
	};

	public static rotate = async (
		caller: TokenVaultCaller,
		id: string,
	): Promise<{ identity: SanitizedMachineIdentity; token: string; client_id: string; expires_at: Date }> => {
		assertStepUp(caller);
		const existing = await MachineIdentityService.findRow(caller, id);
		if (existing.status !== "active") {
			// Refused before anything is written: token_hash is left unchanged.
			throw new ConflictError("Machine identity is revoked.", "MACHINE_IDENTITY_REVOKED");
		}
		const token = `${MACHINE_TOKEN_PREFIX}.${existing.client_id}.${randomBytes(32).toString("base64url")}`;
		const expiresAt = new Date(Date.now() + existing.token_lifetime_seconds * 1000);
		const db = await DB.getInstance();
		const row = await db
			.updateTable("machine_identity")
			.set({ token_hash: sha256Hex(token), token_expires_at: expiresAt, updated_at: new Date() })
			.where("id", "=", existing.id)
			.returningAll()
			.executeTakeFirstOrThrow();

		await MachineIdentityService.writeAudit({
			org_id: caller.orgId,
			identity_id: row.id,
			client_id: row.client_id,
			action: "machine_identity_token_rotated",
			decision: "allow",
			reason: "rotated_by_admin",
		});
		await AuditLogService.notifyAuditSystem({
			action: "machine_identity_token_rotated",
			org_id: caller.orgId,
			user_id: caller.userId,
			details: { identity_id: row.id, client_id: row.client_id },
			message: `Machine identity ${row.name} token rotated`,
		}).catch(() => {
			// The audit row is already in the database; a failed external notify
			// is logged as a static line, so no secret, token, or client id can leak.
			infoLogs("machine identity audit notify failed", LogTypes.ERROR, "MachineIdentityService");
		});

		return { identity: sanitizeIdentity(row), token, client_id: row.client_id, expires_at: expiresAt };
	};

	public static revoke = async (caller: TokenVaultCaller, id: string): Promise<SanitizedMachineIdentity> => {
		assertStepUp(caller);
		const existing = await MachineIdentityService.findRow(caller, id);
		const db = await DB.getInstance();
		const row = await db
			.updateTable("machine_identity")
			.set({
				status: "revoked",
				revoked_at: new Date(),
				revoked_by: caller.userId,
				updated_at: new Date(),
			})
			.where("id", "=", existing.id)
			.returningAll()
			.executeTakeFirstOrThrow();

		await MachineIdentityService.writeAudit({
			org_id: caller.orgId,
			identity_id: row.id,
			client_id: row.client_id,
			action: "machine_identity_revoked",
			decision: "allow",
			reason: "revoked_by_admin",
		});
		await AuditLogService.notifyAuditSystem({
			action: "machine_identity_revoked",
			org_id: caller.orgId,
			user_id: caller.userId,
			details: { identity_id: row.id, client_id: row.client_id },
			message: `Machine identity ${row.name} revoked`,
		}).catch(() => {
			// The audit row is already in the database; a failed external notify
			// is logged as a static line, so no secret, token, or client id can leak.
			infoLogs("machine identity audit notify failed", LogTypes.ERROR, "MachineIdentityService");
		});

		return sanitizeIdentity(row);
	};

	/**
	 * Verify a machine identity token plus its device proof. Every check reads
	 * the row fresh, so revocation takes effect on the very next call.
	 */
	public static verifyToken = async (
		presentedToken: string,
		proof: DeviceProof,
		action?: MachineIdentityPolicyAction,
	): Promise<MachineIdentityRow> => {
		const parts = (presentedToken || "").split(".");
		if (parts.length !== 3 || parts[0] !== MACHINE_TOKEN_PREFIX || !parts[1] || !parts[2]) {
			throw new ForbiddenError("Invalid machine identity token.", "MACHINE_TOKEN_INVALID");
		}
		const [, clientId] = parts;
		const tokenHash = sha256Hex(presentedToken);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("client_id", "=", clientId)
			.where("token_hash", "=", tokenHash)
			.executeTakeFirst();
		// Unknown tokens are not audited. A caller must not be able to fill the log.
		if (!row) {
			throw new ForbiddenError("Invalid machine identity token.", "MACHINE_TOKEN_INVALID");
		}
		if (row.status !== "active") {
			await MachineIdentityService.auditAuthDeny(row, proof, "revoked", action);
			throw new ForbiddenError("Machine identity is revoked.", "MACHINE_IDENTITY_REVOKED");
		}
		if (row.token_expires_at.getTime() <= Date.now()) {
			await MachineIdentityService.auditAuthDeny(row, proof, "expired", action);
			throw new ForbiddenError("Machine identity token expired.", "MACHINE_TOKEN_EXPIRED");
		}
		try {
			MachineIdentityService.assertDeviceProof(row, proof);
		} catch (error) {
			if (error instanceof ForbiddenError) {
				await MachineIdentityService.auditAuthDeny(row, proof, deviceProofDenyReason(error.code), action);
			}
			throw error;
		}
		return row;
	};

	/**
	 * Re-read status, expiry, and token hash immediately before an allow is
	 * recorded. Revocation or rotation between verifyToken and the secret read
	 * still fails closed and writes a deny row.
	 */
	public static assertCurrent = async (
		row: MachineIdentityRow,
		proof: DeviceProof,
		action?: MachineIdentityPolicyAction,
	): Promise<MachineIdentityRow> => {
		const db = await DB.getInstance();
		const fresh = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", row.id)
			.where("org_id", "=", row.org_id)
			.executeTakeFirst();
		if (!fresh || fresh.status !== "active") {
			await MachineIdentityService.auditAuthDeny(fresh ?? row, proof, "revoked", action);
			throw new ForbiddenError("Machine identity is revoked.", "MACHINE_IDENTITY_REVOKED");
		}
		if (fresh.token_expires_at.getTime() <= Date.now()) {
			await MachineIdentityService.auditAuthDeny(fresh, proof, "expired", action);
			throw new ForbiddenError("Machine identity token expired.", "MACHINE_TOKEN_EXPIRED");
		}
		if (fresh.token_hash !== row.token_hash) {
			await MachineIdentityService.auditAuthDeny(fresh, proof, "token_rotated", action);
			throw new ForbiddenError("Invalid machine identity token.", "MACHINE_TOKEN_INVALID");
		}
		return fresh;
	};

	public static assertDeviceProof = (row: MachineIdentityRow, proof: DeviceProof) => {
		if (!proof.deviceProof || proof.deviceTimestamp === undefined || proof.deviceTimestamp === null) {
			throw new ForbiddenError("Device proof is required.", "DEVICE_PROOF_REQUIRED");
		}
		const timestampMs = parseDeviceTimestamp(proof.deviceTimestamp);
		if (Math.abs(Date.now() - timestampMs) > DEVICE_PROOF_FRESHNESS_SECONDS * 1000) {
			throw new ForbiddenError("Device proof timestamp is stale.", "DEVICE_PROOF_STALE");
		}
		const payload = deviceProofPayload(
			proof.deviceTimestamp,
			proof.method,
			proof.path,
			proof.body ?? "",
		);
		if (!verifyDeviceSignature(row.device_key, payload, proof.deviceProof)) {
			throw new ForbiddenError("Device key does not match this identity.", "DEVICE_KEY_MISMATCH");
		}
	};

	private static auditAuthDeny = async (
		row: MachineIdentityRow,
		proof: DeviceProof,
		reason: string,
		action?: MachineIdentityPolicyAction,
	) => {
		const method = (proof.method || "").toUpperCase();
		const auditAction: MachineIdentityAuditAction =
			action === "read" || (action === undefined && method === "GET")
				? "machine_identity_read"
				: "machine_identity_inject";
		await MachineIdentityService.writeAudit({
			org_id: row.org_id,
			identity_id: row.id,
			client_id: row.client_id,
			path: normalizePathPrefix(proof.path || "/").slice(0, MAX_POLICY_PATH_LENGTH),
			action: auditAction,
			decision: "deny",
			reason,
		});
	};

	public static writeAudit = async (input: {
		org_id: string;
		identity_id?: string | null;
		client_id?: string;
		project_id?: string;
		env_id?: string;
		path?: string;
		action: MachineIdentityAuditAction;
		decision: MachineIdentityAuditDecision;
		reason?: string;
	}) => {
		const entry: MachineAuditHashFields = {
			id: randomUUID(),
			org_id: input.org_id,
			identity_id: input.identity_id ?? null,
			client_id: input.client_id ?? "",
			project_id: input.project_id ?? "",
			env_id: input.env_id ?? "",
			path: input.path ?? "",
			action: input.action,
			decision: input.decision,
			reason: input.reason ?? "",
		};
		const db = await DB.getInstance();
		await db.transaction().execute(async (trx) => {
			// Lock the latest hashed entry for this org so concurrent writers
			// cannot fork the chain (the AuditLogService row-lock idea).
			const latest = await trx
				.selectFrom("machine_identity_audit")
				.select("entry_hash")
				.where("org_id", "=", entry.org_id)
				.where("entry_hash", "is not", null)
				.orderBy("created_at", "desc")
				.limit(1)
				.forUpdate()
				.executeTakeFirst();
			const previousHash = latest?.entry_hash || MACHINE_AUDIT_GENESIS_HASH;
			await trx
				.insertInto("machine_identity_audit")
				.values({
					...entry,
					previous_hash: previousHash,
					entry_hash: computeMachineAuditEntryHash(previousHash, entry),
					created_at: new Date(),
				})
				.execute();
		});
	};

	/** Verify one org's machine identity audit chain in the database. */
	public static verifyAuditChain = async (orgId: string): Promise<boolean> => {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("machine_identity_audit")
			.selectAll()
			.where("org_id", "=", orgId)
			.execute();
		return verifyMachineAuditChain(rows);
	};

	private static resolveLifetime(lifetimeSeconds?: number): number {
		if (lifetimeSeconds === undefined || lifetimeSeconds === null) {
			return DEFAULT_TOKEN_LIFETIME_SECONDS;
		}
		if (!Number.isFinite(lifetimeSeconds) || lifetimeSeconds < MIN_TOKEN_LIFETIME_SECONDS) {
			throw new ValidationError(
				`lifetime_seconds must be at least ${MIN_TOKEN_LIFETIME_SECONDS}.`,
				"MACHINE_IDENTITY_LIFETIME_INVALID",
			);
		}
		// Hard maximum: anything above is clamped, never granted.
		return Math.min(Math.floor(lifetimeSeconds), MAX_TOKEN_LIFETIME_SECONDS);
	}

	private static findRow = async (caller: TokenVaultCaller, id: string): Promise<MachineIdentityRow> => {
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", caller.orgId)
			.executeTakeFirst();
		if (!row) throw new NotFoundError("Machine identity not found.", "MACHINE_IDENTITY_NOT_FOUND");
		return row;
	};
}
