import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { AppError, NotFoundError, ConflictError, ValidationError } from "envsync-api/ports/errors";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AuditLogService } from "envsync-api/ports/services";

import {
	asJsonRecord,
	isCredentialEnvelope,
	openJsonCredential,
	redactSecretFields,
	revealSecrets,
	sealJsonCredential,
	sealPlaintextSecrets,
} from "./credential-envelope";
import { getEngine, listEngineTypes } from "./dynamic-secret-engines";
import { EgressAllowlistService } from "./egress.service";
import { VaultPolicyService } from "./vault-policy.service";

const ENGINE_SECRET_KEYS = new Set(["password", "secret_access_key", "client_secret"]);

/** Default lease lifetime: 15 minutes. */
export const DEFAULT_TTL_SECONDS = 900;
/** Maximum lease lifetime for agent requests: 60 minutes. */
export const MAX_TTL_SECONDS = 3600;

function dynamicEngineAad(orgId: string, engineId: string) {
	return `org:${orgId}:dynamic-secret-engine:${engineId}`;
}

function dynamicLeaseAad(orgId: string, leaseId: string) {
	return `org:${orgId}:dynamic-secret-lease:${leaseId}`;
}

function presentEngine<T extends { config: unknown }>(row: T) {
	return {
		...row,
		config: redactSecretFields(asJsonRecord(row.config), ENGINE_SECRET_KEYS) as Record<string, unknown>,
	};
}

function presentLease<T extends { credential_data: unknown }>(row: T) {
	return {
		...row,
		credential_data: {} as Record<string, unknown>,
	};
}

/**
 * Business logic for dynamic secret engines and leases.
 *
 * Engines define how to generate credentials for a target system (Postgres,
 * MySQL, AWS IAM, Azure SP). Leases are the per-app/env bindings that
 * produce actual short-lived credentials.
 */
export class DynamicSecretService {
	// ── Engines ────────────────────────────────────────────────────────────

	public static createEngine = async ({
		org_id,
		engine_type,
		name,
		config,
		enabled = true,
	}: {
		org_id: string;
		engine_type: string;
		name: string;
		config: Record<string, unknown>;
		enabled?: boolean;
	}) => {
		// Validate engine type
		if (!listEngineTypes().includes(engine_type)) {
			throw new ValidationError(`Invalid engine type: ${engine_type}. Must be one of: ${listEngineTypes().join(", ")}`);
		}

		// Validate config through the engine
		const engine = getEngine(engine_type);
		engine.validateConfig(config);

		// Check for duplicate name within org
		const db = await DB.getInstance();
		const existing = await db
			.selectFrom("dynamic_secret_engines")
			.select("id")
			.where("org_id", "=", org_id)
			.where("name", "=", name)
			.executeTakeFirst();

		if (existing) {
			throw new ConflictError(`Dynamic secret engine with name "${name}" already exists in this organization`);
		}

		const id = uuidv4();
		const sealed = await sealPlaintextSecrets(org_id, dynamicEngineAad(org_id, id), config, ENGINE_SECRET_KEYS);
		const record = await db
			.insertInto("dynamic_secret_engines")
			.values({
				id,
				org_id,
				engine_type: engine_type as "postgres" | "mysql",
				name,
				config: sealed.value,
				enabled,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.returningAll()
			.executeTakeFirstOrThrow();

		infoLogs(
			`Created dynamic secret engine ${record.id} (${engine_type}) for org ${org_id}`,
			LogTypes.LOGS,
			"DynamicSecretService",
		);

		return presentEngine(record);
	};

	private static loadEngine = async (id: string, org_id: string) => {
		const db = await DB.getInstance();

		const record = await db
			.selectFrom("dynamic_secret_engines")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.executeTakeFirst();

		if (!record) {
			throw new NotFoundError("Dynamic Secret Engine", id);
		}

		return record;
	};

	/**
	 * The application and environment must belong to this org, and the
	 * environment must belong to that application. Checked before a database
	 * user is minted.
	 */
	private static async assertLeaseTarget(org_id: string, app_id: string, env_type_id: string) {
		const db = await DB.getInstance();
		const app = await db
			.selectFrom("app")
			.select(["id", "org_id"])
			.where("id", "=", app_id)
			.executeTakeFirst();
		if (!app || app.org_id !== org_id) {
			throw new NotFoundError("App", app_id);
		}

		const envType = await db
			.selectFrom("env_type")
			.select(["id", "org_id", "app_id"])
			.where("id", "=", env_type_id)
			.executeTakeFirst();
		if (!envType || envType.org_id !== org_id || envType.app_id !== app_id) {
			throw new NotFoundError("Environment type", env_type_id);
		}
	}

	private static async persistEngineConfig(orgId: string, engineId: string, config: Record<string, unknown>) {
		try {
			const db = await DB.getInstance();
			await db
				.updateTable("dynamic_secret_engines")
				.set({ config, updated_at: new Date() })
				.where("id", "=", engineId)
				.where("org_id", "=", orgId)
				.execute();
		} catch (error) {
			infoLogs(
				`Failed to upgrade dynamic secret engine ${engineId}: ${error instanceof Error ? error.message : "unknown error"}`,
				LogTypes.ERROR,
				"DynamicSecretService",
			);
		}
	}

	private static async ensureEngineSealed(orgId: string, engineId: string, config: unknown) {
		const sealed = await sealPlaintextSecrets(
			orgId,
			dynamicEngineAad(orgId, engineId),
			asJsonRecord(config),
			ENGINE_SECRET_KEYS,
		);
		if (sealed.changed) {
			await this.persistEngineConfig(orgId, engineId, sealed.value);
		}
		return sealed.value;
	}

	private static async engineConfigForUse(orgId: string, engineId: string, config: unknown) {
		const revealed = await revealSecrets(
			orgId,
			dynamicEngineAad(orgId, engineId),
			asJsonRecord(config),
			ENGINE_SECRET_KEYS,
		);
		if (revealed.needsUpgrade) {
			const sealed = await sealPlaintextSecrets(
				orgId,
				dynamicEngineAad(orgId, engineId),
				revealed.value,
				ENGINE_SECRET_KEYS,
			);
			await this.persistEngineConfig(orgId, engineId, sealed.value);
		}
		// A dial runs only when the host is on this org's egress allowlist.
		// Checked here, before any engine is called, so an unlisted, metadata
		// or loopback host never connects and never mints a role. The engine
		// receives the normalized host the row was checked against.
		const dialConfig = { ...asJsonRecord(revealed.value) };
		dialConfig.host = await EgressAllowlistService.assertDialAllowed(orgId, dialConfig.host);
		return dialConfig;
	}

	public static getEngine = async (id: string, org_id: string) => {
		const record = await this.loadEngine(id, org_id);
		const config = await this.ensureEngineSealed(record.org_id, record.id, record.config);
		return presentEngine({ ...record, config });
	};

	public static getAllEngines = async (org_id: string) => {
		const db = await DB.getInstance();
		const rows = await db
			.selectFrom("dynamic_secret_engines")
			.selectAll()
			.where("org_id", "=", org_id)
			.orderBy("created_at", "desc")
			.execute();
		const presented = [];
		for (const row of rows) {
			const config = await this.ensureEngineSealed(row.org_id, row.id, row.config);
			presented.push(presentEngine({ ...row, config }));
		}
		return presented;
	};

	public static updateEngine = async ({
		id,
		org_id,
		name,
		config,
		enabled,
	}: {
		id: string;
		org_id: string;
		name?: string;
		config?: Record<string, unknown>;
		enabled?: boolean;
	}) => {
		const db = await DB.getInstance();

		// Verify engine exists and belongs to org
		const existing = await this.loadEngine(id, org_id);

		// If config changed, validate it
		if (config) {
			const engine = getEngine(existing.engine_type);
			engine.validateConfig(config);
		}

		// Check name uniqueness if changed
		if (name && name !== existing.name) {
			const duplicate = await db
				.selectFrom("dynamic_secret_engines")
				.select("id")
				.where("org_id", "=", org_id)
				.where("name", "=", name)
				.where("id", "!=", id)
				.executeTakeFirst();

			if (duplicate) {
				throw new ConflictError(`Dynamic secret engine with name "${name}" already exists`);
			}
		}

		const updates: Record<string, unknown> = { updated_at: new Date() };
		if (name !== undefined) updates.name = name;
		if (config !== undefined) {
			const sealed = await sealPlaintextSecrets(org_id, dynamicEngineAad(org_id, id), config, ENGINE_SECRET_KEYS);
			updates.config = sealed.value;
		} else {
			const sealed = await sealPlaintextSecrets(
				org_id,
				dynamicEngineAad(org_id, id),
				asJsonRecord(existing.config),
				ENGINE_SECRET_KEYS,
			);
			if (sealed.changed) updates.config = sealed.value;
		}
		if (enabled !== undefined) updates.enabled = enabled;

		const record = await db
			.updateTable("dynamic_secret_engines")
			.set(updates)
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.returningAll()
			.executeTakeFirstOrThrow();

		return presentEngine(record);
	};

	public static deleteEngine = async (id: string, org_id: string) => {
		const db = await DB.getInstance();

		// Verify exists
		await this.loadEngine(id, org_id);

		// Check for active leases
		const activeLeases = await db
			.selectFrom("dynamic_secret_leases")
			.select("id")
			.where("engine_id", "=", id)
			.where("revoked_at", "is", null)
			.where("expires_at", ">", new Date())
			.execute();

		if (activeLeases.length > 0) {
			throw new ConflictError(
				`Cannot delete engine with ${activeLeases.length} active lease(s). Revoke all leases first.`,
			);
		}

		await db
			.deleteFrom("dynamic_secret_engines")
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.executeTakeFirstOrThrow();
	};

	// ── Leases ─────────────────────────────────────────────────────────────

	public static createLease = async ({
		engine_id,
		app_id,
		env_type_id,
		variable_key,
		ttl_seconds,
		org_id,
		subject,
	}: {
		engine_id: string;
		app_id: string;
		env_type_id: string;
		variable_key: string;
		ttl_seconds?: number;
		org_id: string;
		subject: string;
	}) => {
		const db = await DB.getInstance();

		// Verify engine exists and belongs to org
		const engineRecord = await this.loadEngine(engine_id, org_id);

		// Issuing a dynamic credential is deny-by-default.
		await VaultPolicyService.assertAllowed({ org_id, subject, action: "issue", resource: engine_id });

		if (!engineRecord.enabled) {
			throw new ValidationError("Engine is disabled");
		}

		await this.assertLeaseTarget(org_id, app_id, env_type_id);

		const engineConfig = await this.engineConfigForUse(org_id, engineRecord.id, engineRecord.config);
		const engineMaxTtl = Number(engineConfig.max_ttl_seconds);
		const maxTtl =
			Number.isFinite(engineMaxTtl) && engineMaxTtl > 0
				? Math.min(engineMaxTtl, MAX_TTL_SECONDS)
				: MAX_TTL_SECONDS;
		const requestedTtl = ttl_seconds ?? DEFAULT_TTL_SECONDS;
		if (!Number.isFinite(requestedTtl) || requestedTtl <= 0) {
			throw new ValidationError("TTL must be a positive number of seconds", "TTL_INVALID");
		}
		// TTL above the policy maximum is rejected, never silently clamped.
		if (requestedTtl > maxTtl) {
			throw new ValidationError(`TTL ${requestedTtl}s exceeds the maximum of ${maxTtl}s`, "TTL_ABOVE_MAX");
		}
		const resolvedTtl = Math.floor(requestedTtl);

		// Generate credentials through the engine
		const engine = getEngine(engineRecord.engine_type);
		const credentials = await engine.generateCredentials(engineConfig, resolvedTtl, org_id);

		const expiresAt = new Date(Date.now() + resolvedTtl * 1000);
		const leaseId = uuidv4();
		const credential_data = await sealJsonCredential(
			org_id,
			dynamicLeaseAad(org_id, leaseId),
			credentials,
		);

		const lease = await db
			.insertInto("dynamic_secret_leases")
			.values({
				id: leaseId,
				engine_id,
				app_id,
				env_type_id,
				variable_key,
				credential_data,
				expires_at: expiresAt,
				created_by: subject,
				created_at: new Date(),
				updated_at: new Date(),
			})
			.returningAll()
			.executeTakeFirstOrThrow();

		infoLogs(
			`Created lease ${lease.id} for engine ${engine_id}, variable ${variable_key}, expires ${expiresAt.toISOString()}`,
			LogTypes.LOGS,
			"DynamicSecretService",
		);

		// Exactly one audit row per issue step, with no credential material.
		await AuditLogService.notifyAuditSystem({
			action: "dynamic_secret_lease_created",
			org_id,
			user_id: subject,
			details: {
				lease_id: lease.id,
				engine_id,
				app_id,
				env_type_id,
				variable_key,
				ttl_seconds: resolvedTtl,
				decision: "allow",
			},
			message: `Dynamic secret lease created for variable "${variable_key}".`,
		});

		// The generated credential is returned once. Later reads stay redacted.
		return {
			...presentLease(lease),
			credential_data: credentials,
		};
	};

	private static loadLease = async (id: string) => {
		const db = await DB.getInstance();
		const lease = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("id", "=", id)
			.executeTakeFirst();

		if (!lease) {
			throw new NotFoundError("Dynamic Secret Lease", id);
		}
		return lease;
	};

	private static async persistLeaseCredential(leaseId: string, credential: Record<string, unknown>) {
		try {
			const db = await DB.getInstance();
			await db
				.updateTable("dynamic_secret_leases")
				.set({ credential_data: credential, updated_at: new Date() })
				.where("id", "=", leaseId)
				.execute();
		} catch (error) {
			infoLogs(
				`Failed to upgrade dynamic secret lease ${leaseId}: ${error instanceof Error ? error.message : "unknown error"}`,
				LogTypes.ERROR,
				"DynamicSecretService",
			);
		}
	}

	private static storedLeaseCredential(credential: unknown): unknown {
		if (typeof credential !== "string") return credential;
		try {
			return JSON.parse(credential) as unknown;
		} catch {
			return credential;
		}
	}

	private static async ensureLeaseSealed(orgId: string, leaseId: string, credential: unknown) {
		const stored = this.storedLeaseCredential(credential);
		if (isCredentialEnvelope(stored)) return stored;
		const sealed = await sealJsonCredential(orgId, dynamicLeaseAad(orgId, leaseId), asJsonRecord(stored));
		await this.persistLeaseCredential(leaseId, sealed);
		return sealed;
	}

	private static async leaseCredentialForUse(orgId: string, leaseId: string, credential: unknown) {
		const stored = this.storedLeaseCredential(credential);
		if (isCredentialEnvelope(stored)) {
			return asJsonRecord(await openJsonCredential(orgId, dynamicLeaseAad(orgId, leaseId), stored));
		}
		const plain = asJsonRecord(stored);
		const sealed = await sealJsonCredential(orgId, dynamicLeaseAad(orgId, leaseId), plain);
		await this.persistLeaseCredential(leaseId, sealed);
		return plain;
	}

	public static getLease = async (id: string, org_id: string, subject: string) => {
		const lease = await this.loadLease(id);
		await this.loadEngine(lease.engine_id, org_id);
		// Using a dynamic credential is deny-by-default.
		await VaultPolicyService.assertAllowed({ org_id, subject, action: "use", resource: lease.engine_id });

		// A revoked lease is dead: its credential is gone and the next use is
		// refused instead of read. Regression test: "a use after revoke is
		// refused" in agent-vault-lease-rotation.test.ts.
		if (lease.revoked_at) {
			throw new ConflictError("Lease is revoked", "LEASE_REVOKED");
		}

		// Exactly one audit row per use step, with no credential material.
		await AuditLogService.notifyAuditSystem({
			action: "dynamic_secret_lease_used",
			org_id,
			user_id: subject,
			details: { lease_id: lease.id, engine_id: lease.engine_id, decision: "allow" },
			message: "Dynamic secret lease read.",
		});

		const credential_data = await this.ensureLeaseSealed(org_id, lease.id, lease.credential_data);
		return presentLease({ ...lease, credential_data });
	};

	public static getLeasesByEngine = async (engine_id: string, org_id: string, subject: string) => {
		const db = await DB.getInstance();
		await this.loadEngine(engine_id, org_id);
		// Listing leases is a use of the dynamic credential: deny-by-default.
		await VaultPolicyService.assertAllowed({ org_id, subject, action: "use", resource: engine_id });
		const leases = await db
			.selectFrom("dynamic_secret_leases")
			.selectAll()
			.where("engine_id", "=", engine_id)
			.orderBy("created_at", "desc")
			.execute();
		const presented = [];
		for (const lease of leases) {
			const credential_data = await this.ensureLeaseSealed(org_id, lease.id, lease.credential_data);
			presented.push(presentLease({ ...lease, credential_data }));
		}
		return presented;
	};

	/**
	 * Drop the database credential behind a lease.
	 * Throws when the credential cannot be dropped. Callers leave the lease active.
	 */
	private static async dropLeaseCredential(
		lease: { id: string; engine_id: string; credential_data: unknown },
		engineRecord: { id: string; engine_type: string; config: unknown },
		org_id: string,
	) {
		const credential = await this.leaseCredentialForUse(org_id, lease.id, lease.credential_data);
		const config = await this.engineConfigForUse(org_id, engineRecord.id, engineRecord.config);
		const engine = getEngine(engineRecord.engine_type);
		await engine.revokeCredentials(config, credential, org_id);
	}

	public static revokeLease = async (id: string, org_id: string, subject: string) => {
		const db = await DB.getInstance();

		// Get lease and verify org ownership
		const lease = await this.loadLease(id);
		const engineRecord = await this.loadEngine(lease.engine_id, org_id);

		// Revoking a dynamic credential is deny-by-default.
		await VaultPolicyService.assertAllowed({ org_id, subject, action: "revoke", resource: lease.engine_id });

		if (lease.revoked_at) {
			throw new ConflictError("Lease is already revoked");
		}

		try {
			await this.dropLeaseCredential(lease, engineRecord, org_id);
		} catch {
			infoLogs(
				`Failed to revoke credentials for lease ${id}`,
				LogTypes.ERROR,
				"DynamicSecretService",
			);
			throw new AppError(
				"The database credential could not be revoked. The lease is still active.",
				502,
				"LEASE_REVOKE_FAILED",
			);
		}

		await db
			.updateTable("dynamic_secret_leases")
			.set({ revoked_at: new Date(), updated_at: new Date() })
			.where("id", "=", id)
			.executeTakeFirstOrThrow();

		infoLogs(
			`Revoked lease ${id}`,
			LogTypes.LOGS,
			"DynamicSecretService",
		);

		// Exactly one audit row per revoke step, with no credential material.
		await AuditLogService.notifyAuditSystem({
			action: "dynamic_secret_lease_revoked",
			org_id,
			user_id: subject,
			details: {
				lease_id: id,
				engine_id: engineRecord.id,
				app_id: lease.app_id,
				env_type_id: lease.env_type_id,
				variable_key: lease.variable_key,
				decision: "allow",
			},
			message: "Dynamic secret lease revoked.",
		});

		return { id, message: "Lease revoked successfully" };
	};

	/**
	 * Drop the database credential behind every lease that is past its expiry
	 * and mark it revoked. Runs from the expiry worker with no human action.
	 * Pass `org_id` to scope the sweep to one organization (the HTTP cleanup
	 * endpoint); the background worker omits it and scans every org.
	 */
	public static expireLeases = async (now: Date = new Date(), org_id?: string) => {
		const db = await DB.getInstance();

		let query = db
			.selectFrom("dynamic_secret_leases")
			.innerJoin("dynamic_secret_engines", "dynamic_secret_engines.id", "dynamic_secret_leases.engine_id")
			.select([
				"dynamic_secret_leases.id as id",
				"dynamic_secret_leases.engine_id as engine_id",
				"dynamic_secret_leases.app_id as app_id",
				"dynamic_secret_leases.env_type_id as env_type_id",
				"dynamic_secret_leases.variable_key as variable_key",
				"dynamic_secret_leases.credential_data as credential_data",
				"dynamic_secret_leases.created_by as created_by",
				"dynamic_secret_engines.org_id as org_id",
			])
			.where("dynamic_secret_leases.expires_at", "<=", now)
			.where("dynamic_secret_leases.revoked_at", "is", null);
		if (org_id) {
			query = query.where("dynamic_secret_engines.org_id", "=", org_id);
		}
		const leases = await query.execute();

		const expired: {
			id: string;
			engine_id: string;
			org_id: string;
			app_id: string;
			env_type_id: string;
			variable_key: string;
			created_by: string | null;
		}[] = [];

		for (const lease of leases) {
			try {
				const engineRecord = await this.loadEngine(lease.engine_id, lease.org_id);
				await this.dropLeaseCredential(lease, engineRecord, lease.org_id);
				await db
					.updateTable("dynamic_secret_leases")
					.set({ revoked_at: now, updated_at: now })
					.where("id", "=", lease.id)
					.execute();
				expired.push({
					id: lease.id,
					engine_id: lease.engine_id,
					org_id: lease.org_id,
					app_id: lease.app_id,
					env_type_id: lease.env_type_id,
					variable_key: lease.variable_key,
					created_by: (lease.created_by as string | null) ?? null,
				});
				infoLogs(
					`Dropped expired lease ${lease.id} for engine ${lease.engine_id}`,
					LogTypes.LOGS,
					"DynamicSecretService",
				);
			} catch {
				infoLogs(
					`Failed to drop expired lease ${lease.id}; it stays active`,
					LogTypes.ERROR,
					"DynamicSecretService",
				);
			}
		}

		return { expired, cleaned: expired.length };
	};

	/**
	 * Clean up expired leases. Pass `org_id` to count and revoke only one
	 * organization's leases (the HTTP cleanup endpoint); omit it for periodic
	 * background execution across every org.
	 */
	public static cleanupExpiredLeases = async (org_id?: string) => {
		const { cleaned } = await this.expireLeases(new Date(), org_id);

		infoLogs(
			`Cleaned up ${cleaned} expired leases${org_id ? ` for org ${org_id}` : ""}`,
			LogTypes.LOGS,
			"DynamicSecretService",
		);

		return { cleaned };
	};
}
