import { v4 as uuidv4 } from "uuid";

import { DB } from "envsync-api/ports/db";
import { AppError, BusinessRuleError, NotFoundError, ConflictError } from "envsync-api/ports/errors";
import { rsaLayerDecrypt, smartEncrypt } from "envsync-api/ports/helpers";
import infoLogs, { LogTypes } from "envsync-api/ports/logger";
import { AppService } from "envsync-api/ports/services";

import { asJsonRecord, isCredentialEnvelope, openJsonCredential, sealJsonCredential } from "./credential-envelope";
import { EgressAllowlistService } from "./egress.service";
import { getRotationEngine } from "./rotation-engines";
import { VaultPolicyService } from "./vault-policy.service";

// --- Types ---------------------------------------------------------------

function rotationPolicyAad(orgId: string, policyId: string) {
	return `org:${orgId}:rotation-policy:${policyId}`;
}

/** Policies never expose the stored connection config. */
function presentPolicy<T extends Record<string, unknown>>(row: T) {
	const presented = { ...row };
	delete presented.connection_config_encrypted;
	return presented;
}

interface CreatePolicyInput {
	org_id: string;
	app_id: string;
	env_type_id: string;
	variable_key: string;
	engine_type: string;
	schedule_cron: string;
	dual_window_minutes: number;
	enabled: boolean;
	connection_config: Record<string, unknown>;
}

interface UpdatePolicyInput {
	schedule_cron?: string;
	dual_window_minutes?: number;
	enabled?: boolean;
	connection_config?: Record<string, unknown>;
}

// --- Service -------------------------------------------------------------

export class RotationService {
	// ── Policy CRUD ──────────────────────────────────────────────────────

	public static async createPolicy(input: CreatePolicyInput) {
		const db = await DB.getInstance();

		// Prevent duplicate policies for the same variable
		const existing = await db
			.selectFrom("rotation_policies")
			.select("id")
			.where("org_id", "=", input.org_id)
			.where("app_id", "=", input.app_id)
			.where("env_type_id", "=", input.env_type_id)
			.where("variable_key", "=", input.variable_key)
			.executeTakeFirst();

		if (existing) {
			throw new ConflictError(
				`Rotation policy already exists for variable ${input.variable_key} in this environment`,
			);
		}

		// Validate engine config
		const engine = getRotationEngine(input.engine_type);
		engine.validateConfig({ connectionConfig: input.connection_config });

		// The connection config is sealed in miniKMS and never stored in the clear.
		const app = await AppService.getApp({ id: input.app_id });
		if (!app) throw new NotFoundError("App", input.app_id);
		if (app.org_id !== input.org_id) throw new NotFoundError("App", input.app_id);
		await this.loadRotationTarget(input.org_id, input.app_id, input.env_type_id);

		const id = uuidv4();
		const sealedConfig = await sealJsonCredential(
			input.org_id,
			rotationPolicyAad(input.org_id, id),
			asJsonRecord(input.connection_config),
		);

		const now = new Date();
		const policy = await db
			.insertInto("rotation_policies")
			.values({
				id,
				org_id: input.org_id,
				app_id: input.app_id,
				env_type_id: input.env_type_id,
				variable_key: input.variable_key,
				engine_type: input.engine_type as "postgres" | "mysql" | "mongodb" | "aws-iam",
				schedule_cron: input.schedule_cron,
				dual_window_minutes: input.dual_window_minutes,
				enabled: input.enabled,
				connection_config_encrypted: sealedConfig as unknown as string,
				next_rotation_at: this.calculateNextRotation(input.schedule_cron, now),
				created_at: now,
				updated_at: now,
			} as any)
			.returningAll()
			.executeTakeFirstOrThrow();

		return presentPolicy(policy as Record<string, unknown>);
	}

	public static async getPolicies(
		org_id: string,
		filters?: { app_id?: string; env_type_id?: string; enabled?: boolean },
	) {
		const db = await DB.getInstance();
		let query = db
			.selectFrom("rotation_policies")
			.selectAll()
			.where("org_id", "=", org_id);

		if (filters?.app_id) {
			query = query.where("app_id", "=", filters.app_id);
		}
		if (filters?.env_type_id) {
			query = query.where("env_type_id", "=", filters.env_type_id);
		}
		if (filters?.enabled !== undefined) {
			query = query.where("enabled", "=", filters.enabled);
		}

		const rows = await query.orderBy("created_at", "desc").execute();
		return rows.map(row => presentPolicy(row as Record<string, unknown>));
	}

	/** Raw row including the sealed connection config. Internal use only. */
	private static async loadPolicyRow(id: string, org_id: string) {
		const db = await DB.getInstance();
		const policy = await db
			.selectFrom("rotation_policies")
			.selectAll()
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.executeTakeFirst();

		if (!policy) throw new NotFoundError("RotationPolicy", id);
		return policy;
	}

	public static async getPolicyById(id: string, org_id: string) {
		return presentPolicy((await this.loadPolicyRow(id, org_id)) as Record<string, unknown>);
	}

	public static async updatePolicy(id: string, org_id: string, input: UpdatePolicyInput) {
		const db = await DB.getInstance();

		// Verify exists
		await this.getPolicyById(id, org_id);

		const updates: Record<string, unknown> = { updated_at: new Date() };
		if (input.schedule_cron !== undefined) updates.schedule_cron = input.schedule_cron;
		if (input.dual_window_minutes !== undefined) updates.dual_window_minutes = input.dual_window_minutes;
		if (input.enabled !== undefined) updates.enabled = input.enabled;

		if (input.connection_config !== undefined) {
			const sealed = await sealJsonCredential(
				org_id,
				rotationPolicyAad(org_id, id),
				asJsonRecord(input.connection_config),
			);
			updates.connection_config_encrypted = sealed as unknown as string;
		}

		const updated = await db
			.updateTable("rotation_policies")
			.set(updates)
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.returningAll()
			.executeTakeFirstOrThrow();

		return presentPolicy(updated as Record<string, unknown>);
	}

	public static async deletePolicy(id: string, org_id: string) {
		const db = await DB.getInstance();

		// Verify exists
		await this.getPolicyById(id, org_id);

		await db
			.deleteFrom("rotation_policies")
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.execute();
	}

	// ── Rotation Execution ───────────────────────────────────────────────

	/**
	 * Decrypt the stored connection config from miniKMS. A missing config, and
	 * a config that is not a miniKMS envelope, never dial: rotation refuses to
	 * connect rather than falling back to a plaintext or unreadable config.
	 */
	private static async connectionConfigForUse(policy: {
		id: string;
		org_id: string;
		app_id: string;
		connection_config_encrypted?: unknown;
	}): Promise<Record<string, unknown>> {
		const raw = policy.connection_config_encrypted;
		if (raw === null || raw === undefined || raw === "") {
			throw new AppError("Stored credential is not in the encrypted envelope format.", 500, "CREDENTIAL_ENVELOPE_INVALID");
		}
		const stored = typeof raw === "string" ? this.parseStoredConfig(raw) : raw;
		if (!isCredentialEnvelope(stored)) {
			throw new AppError("Stored credential is not in the encrypted envelope format.", 500, "CREDENTIAL_ENVELOPE_INVALID");
		}

		const connectionConfig = asJsonRecord(
			await openJsonCredential(policy.org_id, rotationPolicyAad(policy.org_id, policy.id), stored),
		);
		// A database dial runs only when its host is on this org's egress
		// allowlist, and the engine receives the normalized host. A hostless
		// engine (AWS IAM) has nothing to check here and still runs. A present
		// non-string host fails closed inside the allowlist check.
		const rawHost = connectionConfig.host;
		const hostMissing =
			rawHost === undefined ||
			rawHost === null ||
			(typeof rawHost === "string" && rawHost.trim() === "");
		if (!hostMissing) {
			connectionConfig.host = await EgressAllowlistService.assertDialAllowed(policy.org_id, rawHost);
		}
		return connectionConfig;
	}

	private static parseStoredConfig(raw: string): unknown {
		try {
			return JSON.parse(raw);
		} catch {
			return raw;
		}
	}

	/** Open a credential stored under the app key layer before revoking it. */
	private static async openStoredCredential(appId: string, stored: string): Promise<string> {
		if (!stored) return "";
		if (stored.startsWith("RSA:") || stored.startsWith("HYB:")) {
			const privateKey = await AppService.getManagedAppPrivateKey(appId);
			return rsaLayerDecrypt(stored, privateKey);
		}
		return stored;
	}

	/**
	 * Manual rotation: the caller needs a matching rotate policy (deny by
	 * default), then the rotation runs like a scheduled one and the version is
	 * attributed to the caller.
	 */
	public static async rotatePolicy(policyId: string, org_id: string, subject: string) {
		await VaultPolicyService.assertAllowed({ org_id, subject, action: "rotate", resource: policyId });
		return this.executeRotation(policyId, org_id, subject);
	}

	/**
	 * Execute a rotation for the given policy.
	 *
	 * Implements the dual-credential window:
	 * 1. Refuse an environment outside this application, and a protected environment
	 * 2. Generate a new credential via the engine (connection config from miniKMS)
	 * 3. Encrypt and store the new credential as the variable's value
	 * 4. Store both old and new in rotation_state and record one version row
	 * 5. After dual_window_minutes the old credential is revoked by the scheduler
	 * A failure after the credential is minted drops that credential and rethrows.
	 */
	public static async executeRotation(policyId: string, org_id: string, actor = "scheduler") {
		const db = await DB.getInstance();
		const policy = await this.loadPolicyRow(policyId, org_id);

		if (!policy.enabled) {
			throw new ConflictError("Rotation policy is disabled");
		}

		// Get the app for encryption context
		const app = await AppService.getApp({ id: policy.app_id });
		if (!app || app.org_id !== org_id) throw new NotFoundError("App", policy.app_id);

		await this.loadRotationTarget(org_id, policy.app_id, policy.env_type_id, { rejectProtected: true });

		const engine = getRotationEngine(policy.engine_type);
		const connectionConfig = await this.connectionConfigForUse(policy);
		const result = await engine.generateCredential({ connectionConfig, orgId: org_id });

		try {
			const encryptedCredential = smartEncrypt(result.credential, app.public_key!);

			// SecretService lives in core. Access via public ports only.
			const { SecretService } = await import("envsync-api/ports/services");

			const existingSecret = await SecretService.getSecret({
				key: policy.variable_key,
				app_id: policy.app_id,
				env_type_id: policy.env_type_id,
				org_id,
				user_id: "system",
			});

			if (existingSecret) {
				await SecretService.updateSecret({
					key: policy.variable_key,
					value: encryptedCredential,
					app_id: policy.app_id,
					env_type_id: policy.env_type_id,
					org_id,
					user_id: "system",
				});
			} else {
				await SecretService.createSecret({
					key: policy.variable_key,
					value: encryptedCredential,
					app_id: policy.app_id,
					env_type_id: policy.env_type_id,
					org_id,
					user_id: "system",
				});
			}

			const now = new Date();
			const oldExpiresAt = new Date(now.getTime() + policy.dual_window_minutes * 60 * 1000);

			const previousState = await db
				.selectFrom("rotation_state")
				.selectAll()
				.where("rotation_policy_id", "=", policyId)
				.where("old_credential_revoked", "=", false)
				.orderBy("rotated_at", "desc")
				.executeTakeFirst();

			// One version row per rotation. Metadata only: no value is ever stored.
			const lastVersion = await db
				.selectFrom("secret_rotation_versions")
				.select(["id", "version"])
				.where("rotation_policy_id", "=", policyId)
				.orderBy("version", "desc")
				.executeTakeFirst();
			const versionNumber = (lastVersion?.version ?? 0) + 1;

			const versionRow = await db
				.insertInto("secret_rotation_versions")
				.values({
					id: uuidv4(),
					org_id,
					rotation_policy_id: policyId,
					version: versionNumber,
					actor,
					status: "active",
					created_at: now,
					updated_at: now,
				})
				.returningAll()
				.executeTakeFirstOrThrow();

			const rotationState = await db
				.insertInto("rotation_state")
				.values({
					rotation_policy_id: policyId,
					old_credential_encrypted: previousState?.new_credential_encrypted ?? null,
					new_credential_encrypted: encryptedCredential,
					rotated_at: now,
					old_credential_expires_at: oldExpiresAt,
					old_credential_revoked: false,
					old_version_id: lastVersion?.id ?? null,
					created_at: now,
					updated_at: now,
				} as any)
				.returningAll()
				.executeTakeFirstOrThrow();

			await db
				.updateTable("rotation_policies")
				.set({
					last_rotated_at: now,
					next_rotation_at: this.calculateNextRotation(policy.schedule_cron, now),
					updated_at: now,
				})
				.where("id", "=", policyId)
				.execute();

			// User-driven rotations are audited by the caller (rotation_triggered).
			// Scheduled runs are recorded on the version row because audit_log.user_id
			// references users(id).
			infoLogs(
				`Rotated policy ${policyId} to version ${versionNumber} (actor ${actor})`,
				LogTypes.LOGS,
				"RotationService",
			);

			return {
				rotation_state_id: rotationState.id,
				version: versionRow.version,
				new_credential_stored: true,
				old_credential_expires_at: oldExpiresAt.toISOString(),
			};
		} catch (error) {
			try {
				await engine.revokeCredential({ connectionConfig, orgId: org_id }, result.credential);
			} catch {
				infoLogs(
					`Could not drop the credential minted for policy ${policyId} after rotation failed`,
					LogTypes.ERROR,
					"RotationService",
				);
			}
			throw error;
		}
	}

	// ── Old Credential Revocation ────────────────────────────────────────

	/**
	 * Revoke old credentials that have passed their dual-credential window.
	 * This should be called periodically (e.g., every minute) by a scheduler.
	 */
	public static async revokeExpiredCredentials(org_id?: string) {
		const db = await DB.getInstance();
		const now = new Date();

		// Find all rotation states where old credential has expired but not been revoked
		let query = db
			.selectFrom("rotation_state")
			.innerJoin("rotation_policies", "rotation_policies.id", "rotation_state.rotation_policy_id")
			.select([
				"rotation_state.id as state_id",
				"rotation_state.rotation_policy_id",
				"rotation_state.old_credential_encrypted",
				"rotation_state.old_credential_expires_at",
				"rotation_state.old_version_id",
				"rotation_policies.engine_type",
				"rotation_policies.org_id",
				"rotation_policies.app_id",
				"rotation_policies.connection_config_encrypted",
			])
			.where("rotation_state.old_credential_revoked", "=", false)
			.where("rotation_state.old_credential_expires_at", "<=", now)
			.where("rotation_state.old_credential_encrypted", "is not", null);

		if (org_id) {
			query = query.where("rotation_policies.org_id", "=", org_id);
		}

		const expiredStates = await query.execute();

		const results = await Promise.allSettled(
			expiredStates.map(async state => {
				try {
					const engine = getRotationEngine(state.engine_type);

					// The connection config is decrypted from miniKMS.
					const connectionConfig = await this.connectionConfigForUse({
						id: state.rotation_policy_id,
						org_id: state.org_id,
						app_id: state.app_id,
						connection_config_encrypted: state.connection_config_encrypted,
					});

					// The old credential is stored under the app key layer; open it
					// before the engine revokes it.
					const oldCredential = await this.openStoredCredential(state.app_id, state.old_credential_encrypted ?? "");
					await engine.revokeCredential({ connectionConfig, orgId: state.org_id }, oldCredential);

					// Mark as revoked
					await db
						.updateTable("rotation_state")
						.set({
							old_credential_revoked: true,
							revoked_at: now,
							updated_at: now,
						})
						.where("id", "=", state.state_id)
						.execute();

					// The version the old credential belongs to is revoked with it.
					if (state.old_version_id) {
						await db
							.updateTable("secret_rotation_versions")
							.set({ status: "revoked", revoked_at: now, updated_at: now })
							.where("id", "=", state.old_version_id)
							.execute();
					}

					return { state_id: state.state_id, revoked: true };
				} catch (error) {
					return {
						state_id: state.state_id,
						revoked: false,
						error: error instanceof Error ? error.message : "Unknown error",
					};
				}
			}),
		);

		return results;
	}

	// ── State Queries ────────────────────────────────────────────────────

	/**
	 * Version history for one policy: number, time, actor and status. Never a
	 * credential or any other value.
	 */
	public static async getVersions(policyId: string, org_id: string) {
		const db = await DB.getInstance();
		await this.getPolicyById(policyId, org_id);

		return db
			.selectFrom("secret_rotation_versions")
			.select(["version", "created_at", "actor", "status"])
			.where("rotation_policy_id", "=", policyId)
			.orderBy("version", "desc")
			.execute();
	}

	public static async getRotationStates(policyId: string, org_id: string) {
		const db = await DB.getInstance();

		// Verify policy belongs to org
		await this.getPolicyById(policyId, org_id);

		const rows = await db
			.selectFrom("rotation_state")
			.selectAll()
			.where("rotation_policy_id", "=", policyId)
			.orderBy("rotated_at", "desc")
			.limit(50)
			.execute();

		// Rotation state is metadata: no credential material in a response.
		return rows.map(row => {
			const presented = { ...row } as Record<string, unknown>;
			delete presented.old_credential_encrypted;
			delete presented.new_credential_encrypted;
			return presented;
		});
	}

	public static async getActiveRotationState(policyId: string) {
		const db = await DB.getInstance();
		return db
			.selectFrom("rotation_state")
			.selectAll()
			.where("rotation_policy_id", "=", policyId)
			.where("old_credential_revoked", "=", false)
			.orderBy("rotated_at", "desc")
			.executeTakeFirst();
	}

	// ── Helpers ──────────────────────────────────────────────────────────

	/**
	 * The environment must belong to this org and this application.
	 * Execution also refuses a protected environment before a role is minted.
	 */
	private static async loadRotationTarget(
		orgId: string,
		appId: string,
		envTypeId: string,
		options?: { rejectProtected?: boolean },
	) {
		const db = await DB.getInstance();
		const envType = await db
			.selectFrom("env_type")
			.select(["id", "org_id", "app_id", "is_protected"])
			.where("id", "=", envTypeId)
			.executeTakeFirst();
		if (!envType || envType.org_id !== orgId || envType.app_id !== appId) {
			throw new NotFoundError("Environment type", envTypeId);
		}
		if (options?.rejectProtected && envType.is_protected) {
			throw new BusinessRuleError(
				"Protected environments require a change request.",
				409,
				"PROTECTED_ENV_REQUIRES_CHANGE_REQUEST",
			);
		}
		return envType;
	}

	/**
	 * Parse one cron field into (start, end, step) ranges. Returns null when the
	 * field is malformed, so a bad pattern can never yield a NaN date.
	 */
	private static parseCronField(field: string, min: number, max: number): Array<[number, number, number]> | null {
		const ranges: Array<[number, number, number]> = [];
		for (const raw of field.split(",")) {
			const part = raw.trim();
			if (part === "") return null;
			const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
			if (!match) return null;
			const step = match[2] === undefined ? 1 : Number(match[2]);
			if (!Number.isInteger(step) || step < 1) return null;
			let lo: number;
			let hi: number;
			if (match[1] === "*") {
				lo = min;
				hi = max;
			} else if (match[1].includes("-")) {
				const bounds = match[1].split("-").map(Number);
				lo = bounds[0];
				hi = bounds[1];
			} else {
				lo = Number(match[1]);
				hi = lo;
			}
			if (!Number.isInteger(lo) || !Number.isInteger(hi) || lo < min || hi > max || lo > hi) return null;
			ranges.push([lo, hi, step]);
		}
		return ranges.length > 0 ? ranges : null;
	}

	private static cronFieldMatches(ranges: Array<[number, number, number]>, value: number): boolean {
		return ranges.some(([lo, hi, step]) => value >= lo && value <= hi && (value - lo) % step === 0);
	}

	/**
	 * Next run time for a 5-field cron expression (minute hour dom month dow).
	 * Supports wildcards, step values (star-slash-6, 10-30/5), ranges and
	 * lists. Falls back to 24 hours when the pattern is unparseable or never
	 * matches, and never returns an invalid date.
	 */
	private static calculateNextRotation(cron: string, from: Date): Date {
		const fallback = () => new Date(from.getTime() + 24 * 60 * 60 * 1000);
		const parts = (cron || "").trim().split(/\s+/);
		if (parts.length !== 5) return fallback();
		const minute = this.parseCronField(parts[0], 0, 59);
		const hour = this.parseCronField(parts[1], 0, 23);
		const dom = this.parseCronField(parts[2], 1, 31);
		const month = this.parseCronField(parts[3], 1, 12);
		const dow = this.parseCronField(parts[4], 0, 7);
		if (!minute || !hour || !dom || !month || !dow) return fallback();

		const next = new Date(from);
		next.setSeconds(0, 0);
		next.setMinutes(next.getMinutes() + 1);
		const limit = from.getTime() + 366 * 24 * 60 * 60 * 1000;
		while (next.getTime() <= limit) {
			const day = next.getDay();
			// Cron lets 7 mean Sunday as well as 0.
			const dowOk = this.cronFieldMatches(dow, day) || this.cronFieldMatches(dow, day === 0 ? 7 : day);
			if (
				this.cronFieldMatches(minute, next.getMinutes()) &&
				this.cronFieldMatches(hour, next.getHours()) &&
				this.cronFieldMatches(dom, next.getDate()) &&
				this.cronFieldMatches(month, next.getMonth() + 1) &&
				dowOk
			) {
				return next;
			}
			next.setMinutes(next.getMinutes() + 1);
		}
		return fallback();
	}
}
