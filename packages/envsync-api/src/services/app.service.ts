import { v4 as uuidv4 } from "uuid";
import { sql } from "kysely";

import { cacheAside, invalidateCache } from "@/helpers/cache";
import { CacheKeys, CacheTTL } from "@/helpers/cache-keys";
import { DB } from "@/libs/db";
import { orNotFound, NotFoundError, ConflictError, ValidationError } from "@/libs/errors";
import { isUniqueViolation } from "@/helpers/postgres";
import infoLogs, { LogTypes } from "@/libs/logger";
import { appsCreated } from "@/libs/telemetry/metrics";
import { KMSClient } from "@/libs/kms/client";
import { getVaultSessionToken } from "@/libs/kms/session-manager";
import { runSaga } from "@/helpers/saga";
import {
	generateKeyPair,
	wrapManagedPrivateKey,
	unwrapManagedPrivateKey,
} from "@/helpers/key-store";
import { AuthorizationService } from "@/services/authorization.service";
import { assertMemberVaultScope, isVaultScopeDenied } from "@/services/vault-scope.service";
import { EnvTypeService } from "@/services/env_type.service";
import { appCreateNeedsByokPlan } from "@/services/app-create-policy";
import { PlanLimitService } from "@/services/plan_limit.service";

export class AppService {
	private static getEnvCountsByOrg = async ({
		org_id,
		app_id,
	}: {
		org_id: string;
		app_id?: string;
	}) => {
		const db = await DB.getInstance();

		const rows = await sql<{ app_id: string; count: number }>`
			WITH ranked AS (
				SELECT
					env_store_pit.app_id AS app_id,
					env_store_pit_change_request.operation AS operation,
					ROW_NUMBER() OVER (
						PARTITION BY env_store_pit.app_id, env_store_pit.env_type_id, env_store_pit_change_request.key
						ORDER BY env_store_pit.created_at DESC, env_store_pit_change_request.created_at DESC
					) AS rn
				FROM env_store_pit
				INNER JOIN env_store_pit_change_request
					ON env_store_pit.id = env_store_pit_change_request.env_store_pit_id
				WHERE env_store_pit.org_id = ${org_id}
				${app_id ? sql`AND env_store_pit.app_id = ${app_id}` : sql``}
			)
			SELECT app_id, COUNT(*)::int AS count
			FROM ranked
			WHERE rn = 1 AND operation <> ${"DELETE"}
			GROUP BY app_id
		`.execute(db);

		return new Map(rows.rows.map(row => [row.app_id, Number(row.count)]));
	};

	private static getSecretCountsByOrg = async ({
		org_id,
		app_id,
	}: {
		org_id: string;
		app_id?: string;
	}) => {
		const db = await DB.getInstance();

		const rows = await sql<{ app_id: string; count: number }>`
			WITH ranked AS (
				SELECT
					secret_store_pit.app_id AS app_id,
					secret_store_pit_change_request.operation AS operation,
					ROW_NUMBER() OVER (
						PARTITION BY secret_store_pit.app_id, secret_store_pit.env_type_id, secret_store_pit_change_request.key
						ORDER BY secret_store_pit.created_at DESC, secret_store_pit_change_request.created_at DESC
					) AS rn
				FROM secret_store_pit
				INNER JOIN secret_store_pit_change_request
					ON secret_store_pit.id = secret_store_pit_change_request.secret_store_pit_id
				WHERE secret_store_pit.org_id = ${org_id}
				${app_id ? sql`AND secret_store_pit.app_id = ${app_id}` : sql``}
			)
			SELECT app_id, COUNT(*)::int AS count
			FROM ranked
			WHERE rn = 1 AND operation <> ${"DELETE"}
			GROUP BY app_id
		`.execute(db);

		return new Map(rows.rows.map(row => [row.app_id, Number(row.count)]));
	};

	public static createApp = async ({
		name,
		org_id,
		description,
		metadata,
		enable_secrets,
		is_managed_secret = false,
		public_key = null,
		private_key = null,
	}: {
		name: string;
		org_id: string;
		description: string;
		metadata: Record<string, any>;
		enable_secrets: boolean;
		is_managed_secret?: boolean;
		public_key?: string | null;
		private_key?: string | null;
	}) => {
		const projectName = name.trim();
		if (!projectName) {
			throw new ValidationError("Project name is required");
		}

		const db = await DB.getInstance();

		const existing = await db
			.selectFrom("app")
			.select("id")
			.where("name", "=", projectName)
			.where("org_id", "=", org_id)
			.executeTakeFirst();

		if (existing) {
			throw new ConflictError("Project name already exists in this organization");
		}

		await PlanLimitService.assertCount(org_id, "projects");
		if (appCreateNeedsByokPlan(enable_secrets, is_managed_secret)) {
			await PlanLimitService.assertFeature(org_id, "byok_secrets");
		}

		const appId = uuidv4();
		let storedPrivateKey = private_key ?? null;
		if (is_managed_secret && storedPrivateKey) {
			storedPrivateKey = await wrapManagedPrivateKey(org_id, appId, storedPrivateKey);
		}

		const ctx: {
			app?: {
				id: string;
				name: string;
				description: string;
				org_id: string;
				enable_secrets: boolean;
				is_managed_secret: boolean;
				public_key: string | null | undefined;
				metadata: Record<string, unknown>;
				created_at: Date;
				updated_at: Date;
			};
			defaultEnvTypeId?: string;
		} = {};
		try {
			await runSaga("createApp", ctx, [
				{
					name: "db-insert",
					execute: async c => {
						const db = await DB.getInstance();
						c.app = await db
							.insertInto("app")
							.values({
								id: appId,
								name: projectName,
								org_id,
								description,
								metadata,
								created_at: new Date(),
								updated_at: new Date(),
								enable_secrets,
								is_managed_secret,
								public_key,
								private_key: storedPrivateKey,
							})
							.returning([
								"id",
								"name",
								"description",
								"org_id",
								"enable_secrets",
								"is_managed_secret",
								"public_key",
								"metadata",
								"created_at",
								"updated_at",
							])
							.executeTakeFirstOrThrow();
					},
					compensate: async c => {
						if (c.app) {
							const db = await DB.getInstance();
							await db.deleteFrom("app").where("id", "=", c.app.id).execute();
						}
					},
				},
				{
					name: "fga-write",
					execute: async c => {
						await AuthorizationService.writeAppOrgRelation(c.app!.id, org_id);
					},
					compensate: async c => {
						if (c.app) {
							await AuthorizationService.deleteResourceTuples("app", c.app.id);
						}
					},
				},
				{
					name: "default-env-type",
					execute: async c => {
						const envType = await EnvTypeService.createEnvType({
							name: "Development",
							org_id,
							app_id: c.app!.id,
							color: "#22c55e",
							is_default: true,
							is_protected: false,
						});
						c.defaultEnvTypeId = envType.id;
					},
					compensate: async c => {
						if (c.defaultEnvTypeId) {
							await EnvTypeService.deleteEnvType(c.defaultEnvTypeId);
						}
					},
				},
				{
					name: "cache-invalidate",
					execute: async () => {
						await invalidateCache(CacheKeys.appsByOrg(org_id));
					},
				},
			]);
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new ConflictError("Project name already exists in this organization");
			}
			throw error;
		}

		appsCreated.add(1);
		return ctx.app!;
	};

	public static getApp = async ({ id }: { id: string }) => {
		return cacheAside(CacheKeys.app(id), CacheTTL.SHORT, async () => {
			const db = await DB.getInstance();

			const app = await orNotFound(
				db
					.selectFrom("app")
					.select([
						"id",
						"name",
						"description",
						"org_id",
						"enable_secrets",
						"is_managed_secret",
						"public_key",
						"metadata",
						"created_at",
						"updated_at",
					])
					.where("id", "=", id)
					.executeTakeFirstOrThrow(),
				"App",
				id,
			);

			return app;
		});
	};

	/**
	 * Secrets need an RSA public key. Older projects enabled secrets without storing one.
	 * Generate a managed keypair in that case so writes do not call publicEncrypt with null.
	 */
	public static ensureEncryptionKey = async (app: {
		id: string;
		org_id: string;
		public_key?: string | null;
	}) => {
		if (app.public_key) return app.public_key;

		const db = await DB.getInstance();
		const current = await db
			.selectFrom("app")
			.select(["public_key", "org_id"])
			.where("id", "=", app.id)
			.executeTakeFirst();
		if (current?.public_key) return current.public_key;

		const keypair = generateKeyPair();
		const storedPrivateKey = await wrapManagedPrivateKey(app.org_id, app.id, keypair.privateKey);
		const updated = await db
			.updateTable("app")
			.set({
				public_key: keypair.publicKey,
				private_key: storedPrivateKey,
				is_managed_secret: true,
				updated_at: new Date(),
			})
			.where("id", "=", app.id)
			.where("public_key", "is", null)
			.returning("public_key")
			.executeTakeFirst();

		await invalidateCache(CacheKeys.app(app.id), CacheKeys.appsByOrg(app.org_id));
		if (updated?.public_key) return updated.public_key;

		const raced = await db
			.selectFrom("app")
			.select("public_key")
			.where("id", "=", app.id)
			.executeTakeFirst();
		if (!raced?.public_key) {
			throw new ValidationError("This project has no encryption key.");
		}
		return raced.public_key;
	};

	public static updateApp = async (
		id: string,
		data: {
			name?: string;
			description?: string;
			metadata?: Record<string, any>;
		},
	) => {
		const db = await DB.getInstance();

		// Fetch app to get org_id for invalidation
		const app = await orNotFound(
			db.selectFrom("app").select("org_id").where("id", "=", id).executeTakeFirstOrThrow(),
			"App",
			id,
		);

		const next = { ...data };
		if (next.name !== undefined) {
			next.name = next.name.trim();
			if (!next.name) {
				throw new ValidationError("Project name is required");
			}
			const clash = await db
				.selectFrom("app")
				.select("id")
				.where("org_id", "=", app.org_id)
				.where("name", "=", next.name)
				.where("id", "!=", id)
				.executeTakeFirst();
			if (clash) {
				throw new ConflictError("Project name already exists in this organization");
			}
		}

		try {
			await db
				.updateTable("app")
				.set({
					...next,
					updated_at: new Date(),
				})
				.where("id", "=", id)
				.execute();
		} catch (error) {
			if (isUniqueViolation(error)) {
				throw new ConflictError("Project name already exists in this organization");
			}
			throw error;
		}

		await invalidateCache(CacheKeys.app(id), CacheKeys.appsByOrg(app.org_id));
	};

	public static deleteApp = async ({ id }: { id: string }) => {
		const db = await DB.getInstance();

		const app = await orNotFound(
			db.selectFrom("app").select("org_id").where("id", "=", id).executeTakeFirstOrThrow(),
			"App",
			id,
		);

		// Captured after the delete commits so the cache step can drop hashes even
		// if the first invalidation is skipped. app_id is ON DELETE SET NULL, so
		// these rows have to go before the app row or they become org-wide.
		const removedTokenHashes: string[] = [];
		const removedTokenOrgIds = new Set<string>();

		await runSaga("deleteApp", {}, [
			{
				name: "db-delete",
				execute: async () => {
					const database = await DB.getInstance();
					const removed = await database.transaction().execute(async trx => {
						await trx
							.selectFrom("app")
							.select("id")
							.where("id", "=", id)
							.forUpdate()
							.executeTakeFirstOrThrow();
						const tokens = await trx
							.deleteFrom("service_tokens")
							.where("app_id", "=", id)
							.returning(["token_hash", "org_id"])
							.execute();
						await trx.deleteFrom("app").where("id", "=", id).executeTakeFirstOrThrow();
						return tokens;
					});
					for (const token of removed) {
						removedTokenHashes.push(token.token_hash);
						removedTokenOrgIds.add(token.org_id);
					}
					if (removedTokenHashes.length > 0) {
						await invalidateCache(
							...removedTokenHashes.map(hash => CacheKeys.serviceTokenByHash(hash)),
							...[...removedTokenOrgIds].map(orgId => CacheKeys.serviceTokensByOrg(orgId)),
						);
					}
				},
			},
			{
				name: "fga-cleanup",
				execute: async () => {
					await AuthorizationService.deleteResourceTuples("app", id);
				},
			},
			{
				name: "cache-invalidate",
				execute: async () => {
					await invalidateCache(
						CacheKeys.app(id),
						CacheKeys.appsByOrg(app.org_id),
						...removedTokenHashes.map(hash => CacheKeys.serviceTokenByHash(hash)),
						...[...removedTokenOrgIds].map(orgId => CacheKeys.serviceTokensByOrg(orgId)),
					);
				},
			},
		]);
	};

	public static getAllApps = async (org_id: string) => {
		return cacheAside(CacheKeys.appsByOrg(org_id), CacheTTL.SHORT, async () => {
			const db = await DB.getInstance();

			const apps = await db
				.selectFrom("app")
				.select([
					"id",
					"name",
					"description",
					"org_id",
					"enable_secrets",
					"is_managed_secret",
					"public_key",
					"metadata",
					"created_at",
					"updated_at",
				])
				.where("org_id", "=", org_id)
				.execute();

			return apps;
		});
	};

	public static getAppEnvTypes = async ({ app_id }: { app_id: string }) => {
		const db = await DB.getInstance();

		const envTypes = await db
			.selectFrom("env_type")
			.select([
				"id",
				"name",
				"org_id",
				"app_id",
				"is_default",
				"is_protected",
				"color",
				"created_at",
				"updated_at",
			])
			.where("app_id", "=", app_id)
			.execute();

		return envTypes;
	};

	public static getEnvCountByApp = async ({
		app_id,
		org_id,
		user_id,
	}: {
		app_id: string;
		org_id: string;
		user_id: string;
	}) => {
		await assertMemberVaultScope(user_id, org_id, app_id);
		const fastCount = (await AppService.getEnvCountsByOrg({ org_id, app_id })).get(app_id) ?? 0;
		if (fastCount > 0) {
			return fastCount;
		}

		const db = await DB.getInstance();
		const envTypes = await db
			.selectFrom("env_type")
			.select("id")
			.where("app_id", "=", app_id)
			.where("org_id", "=", org_id)
			.execute();

		if (envTypes.length === 0) return 0;

		try {
			const kms = await KMSClient.getInstance();
			const sessionToken = await getVaultSessionToken(user_id, org_id, "vault:read");
			const counts = await Promise.all(
				envTypes.map(async et => {
					const entries = await kms.vaultList(org_id, app_id, "env", et.id, sessionToken);
					return entries.length;
				}),
			);
			return counts.reduce((sum, c) => sum + c, 0);
		} catch (err) {
			if (isVaultScopeDenied(err)) throw err;
			infoLogs(
				`Failed to fetch env count for app ${app_id}: ${err instanceof Error ? err.message : err}`,
				LogTypes.ERROR,
				"AppService",
			);
			return 0;
		}
	};

	public static getSecretCountByApp = async ({
		app_id,
		org_id,
		user_id,
	}: {
		app_id: string;
		org_id: string;
		user_id: string;
	}) => {
		await assertMemberVaultScope(user_id, org_id, app_id);
		const fastCount = (await AppService.getSecretCountsByOrg({ org_id, app_id })).get(app_id) ?? 0;
		if (fastCount > 0) {
			return fastCount;
		}

		const db = await DB.getInstance();
		const envTypes = await db
			.selectFrom("env_type")
			.select("id")
			.where("app_id", "=", app_id)
			.where("org_id", "=", org_id)
			.execute();

		if (envTypes.length === 0) return 0;

		try {
			const kms = await KMSClient.getInstance();
			const sessionToken = await getVaultSessionToken(user_id, org_id, "vault:read");
			const counts = await Promise.all(
				envTypes.map(async et => {
					const entries = await kms.vaultList(org_id, app_id, "secret", et.id, sessionToken);
					return entries.length;
				}),
			);
			return counts.reduce((sum, c) => sum + c, 0);
		} catch (err) {
			if (isVaultScopeDenied(err)) throw err;
			infoLogs(
				`Failed to fetch secret count for app ${app_id}: ${err instanceof Error ? err.message : err}`,
				LogTypes.ERROR,
				"AppService",
			);
			return 0;
		}
	};

	public static getConfigCountsByOrg = async ({ org_id }: { org_id: string }) => {
		const [envCounts, secretCounts] = await Promise.all([
			AppService.getEnvCountsByOrg({ org_id }),
			AppService.getSecretCountsByOrg({ org_id }),
		]);

		return { envCounts, secretCounts };
	};

	public static getManagedAppPrivateKey = async (app_id: string) => {
		const db = await DB.getInstance();

		const app = await db
			.selectFrom("app")
			.select(["private_key", "org_id"])
			.where("is_managed_secret", "=", true)
			.where("id", "=", app_id)
			.executeTakeFirst();

		if (!app?.private_key) {
			throw new NotFoundError("Managed app private key", app_id);
		}

		return unwrapManagedPrivateKey(app.org_id, app_id, app.private_key);
	};
}
