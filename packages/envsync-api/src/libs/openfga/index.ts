import { OpenFgaClient, type ClientCheckRequest, type ClientReadRequest, type ClientWriteRequest, type TupleKey } from "@openfga/sdk";
import { SpanKind } from "@opentelemetry/api";

import infoLogs, { LogTypes } from "@/libs/logger";
import { withSpan } from "@/libs/telemetry";
import { externalServiceCalls } from "@/libs/telemetry/metrics";
import { config } from "@/utils/env";

import { executeOpenFgaBatch, type OpenFgaCheckClient } from "./batch-check";
import { authorizationModelDef } from "./model";
import {
	invalidatePermissionTuples,
	resolvePermissionChecks,
	type PermissionCheck,
} from "./permission-cache";

export class FGAClient {
	private static instance: Promise<FGAClient> | undefined;

	private client!: OpenFgaClient;
	private storeId: string = "";
	private modelId: string = "";

	private constructor() {}

	private static errorMessage(err: unknown): string {
		return err instanceof Error ? err.message : String(err);
	}

	static getInstance(): Promise<FGAClient> {
		this.instance ??= this._getInstance().catch(err => {
			this.instance = undefined;
			throw err;
		});
		return this.instance;
	}

	private static async _getInstance(): Promise<FGAClient> {
		const fga = new FGAClient();
		await fga.init();
		return fga;
	}

	private async init(): Promise<void> {
		const apiUrl = config.OPENFGA_API_URL;

		try {
			// If store ID is pre-configured, use it directly
			if (config.OPENFGA_STORE_ID) {
				this.storeId = config.OPENFGA_STORE_ID;
				this.modelId = config.OPENFGA_MODEL_ID || "";

				this.client = new OpenFgaClient({
					apiUrl,
					storeId: this.storeId,
					authorizationModelId: this.modelId || undefined,
				});

				infoLogs(
					`OpenFGA connected (store=${this.storeId}, model=${this.modelId || "unset"}). ` +
						`Pinned OPENFGA_MODEL_ID is not rewritten on boot; after FGA model changes run \`bun run cli init\` or e2e-setup so org admins pick up can_manage_org_settings.`,
					LogTypes.LOGS,
					"OpenFGA",
				);
				return;
			}

			// Bootstrap: create store and write model
			const bootstrapClient = new OpenFgaClient({ apiUrl });

			// Create store
			const { id: storeId } = await bootstrapClient.createStore({ name: "envsync" });
			if (!storeId) throw new Error("OpenFGA: failed to create store");
			this.storeId = storeId;

			// Write authorization model
			const modelClient = new OpenFgaClient({ apiUrl, storeId: this.storeId });
			const { authorization_model_id: modelId } = await modelClient.writeAuthorizationModel(authorizationModelDef);
			if (!modelId) throw new Error("OpenFGA: failed to write authorization model");
			this.modelId = modelId;

			this.client = new OpenFgaClient({
				apiUrl,
				storeId: this.storeId,
				authorizationModelId: this.modelId,
			});

			infoLogs(
				`OpenFGA bootstrapped (store=${this.storeId}, model=${this.modelId}). ` +
					`Set OPENFGA_STORE_ID=${this.storeId} and OPENFGA_MODEL_ID=${this.modelId} in .env to skip bootstrap next time.`,
				LogTypes.LOGS,
				"OpenFGA",
			);
		} catch (err) {
			infoLogs(`OpenFGA initialization failed: ${FGAClient.errorMessage(err)}`, LogTypes.ERROR, "OpenFGA");
			throw err;
		}
	}

	get store(): string {
		return this.storeId;
	}

	get model(): string {
		return this.modelId;
	}

	private openFgaCheckClient(): OpenFgaCheckClient {
		const batchCheck = this.client.batchCheck;
		return {
			batchCheck: batchCheck
				? body => batchCheck.call(this.client, body)
				: undefined,
			check: body => this.client.check(body),
		};
	}

	private loadPermissions(missing: PermissionCheck[]): Promise<Map<string, boolean>> {
		return executeOpenFgaBatch(missing, this.openFgaCheckClient());
	}

	private tracedLoad(
		spanName: string,
		extra: Record<string, string | number>,
		method: "check" | "batchCheck",
		missing: PermissionCheck[],
	): Promise<Map<string, boolean>> {
		const apiUrl = new URL(config.OPENFGA_API_URL);
		return withSpan(spanName, this.spanAttributes(apiUrl, extra), async () => {
			externalServiceCalls.add(1, { "peer.service": "openfga", "rpc.method": method });
			return this.loadPermissions(missing);
		}, SpanKind.CLIENT);
	}

	private spanAttributes(apiUrl: URL, extra: Record<string, string | number>): Record<string, string | number> {
		return {
			"rpc.system": "http",
			"peer.service": "openfga",
			"server.address": apiUrl.hostname,
			"server.port": Number(apiUrl.port || (apiUrl.protocol === "https:" ? "443" : "80")),
			"network.peer.address": apiUrl.hostname,
			...extra,
		};
	}

	/**
	 * Check if a user has a relation to an object.
	 * Repeated checks for the same org, user, relation, and object coalesce
	 * and reuse a short-lived result until a tuple write drops it.
	 */
	async check(user: string, relation: string, object: string, orgId?: string): Promise<boolean> {
		const permissionCheck: PermissionCheck = { user, relation, object, orgId };
		try {
			const results = await resolvePermissionChecks([permissionCheck], missing => this.tracedLoad("openfga check", {
				"fga.relation": relation,
				"fga.object": object,
			}, "check", missing));
			const result = results.get(`${relation}:${object}`) ?? false;
			infoLogs(
				`check succeeded user=${user} relation=${relation} object=${object} allowed=${result}`,
				LogTypes.LOGS,
				"OpenFGA",
			);
			return result;
		} catch (err) {
			infoLogs(
				`check failed user=${user} relation=${relation} object=${object}: ${FGAClient.errorMessage(err)}`,
				LogTypes.ERROR,
				"OpenFGA",
			);
			throw err;
		}
	}

	/**
	 * Batch-check permissions. Uses OpenFGA BatchCheck (one HTTP round trip).
	 * Falls back to individual checks when this server does not expose that route.
	 * Cached decisions are not sent again until they expire or a write invalidates them.
	 */
	async batchCheck(checks: Array<ClientCheckRequest & { orgId?: string }>): Promise<Map<string, boolean>> {
		if (checks.length === 0) return new Map();

		const permissionChecks: PermissionCheck[] = checks.map(check => ({
			user: check.user,
			relation: check.relation,
			object: check.object,
			orgId: check.orgId,
		}));
		try {
			const results = await resolvePermissionChecks(permissionChecks, missing => this.tracedLoad("openfga batchCheck", {
				"fga.batch_size": missing.length,
			}, "batchCheck", missing));
			infoLogs(`batchCheck succeeded count=${checks.length}`, LogTypes.LOGS, "OpenFGA");
			return results;
		} catch (err) {
			infoLogs(
				`batchCheck failed count=${checks.length}: ${FGAClient.errorMessage(err)}`,
				LogTypes.ERROR,
				"OpenFGA",
			);
			throw err;
		}
	}

	/**
	 * Write relationship tuples (grants).
	 * OpenFGA allows max 10 writes per call; this method handles batching.
	 */
	async writeTuples(tuples: TupleKey[]): Promise<void> {
		const apiUrl = new URL(config.OPENFGA_API_URL);
		return withSpan("openfga writeTuples", {
			"rpc.system": "http",
			"peer.service": "openfga",
			"server.address": apiUrl.hostname,
			"server.port": Number(apiUrl.port || (apiUrl.protocol === "https:" ? "443" : "80")),
			"network.peer.address": apiUrl.hostname,
			"fga.batch_size": tuples.length,
		}, async () => {
			externalServiceCalls.add(1, { "peer.service": "openfga", "rpc.method": "writeTuples" });
			try {
				const BATCH_SIZE = 10;
				for (let i = 0; i < tuples.length; i += BATCH_SIZE) {
					const batch = tuples.slice(i, i + BATCH_SIZE);
					await this.client.write(
						{ writes: batch },
						{ authorizationModelId: this.modelId },
					);
				}
				invalidatePermissionTuples(tuples);
				infoLogs(`writeTuples succeeded count=${tuples.length}`, LogTypes.LOGS, "OpenFGA");
			} catch (err) {
				infoLogs(
					`writeTuples failed count=${tuples.length}: ${FGAClient.errorMessage(err)}`,
					LogTypes.ERROR,
					"OpenFGA",
				);
				throw err;
			}
		}, SpanKind.CLIENT);
	}

	/**
	 * Delete relationship tuples (revocations).
	 */
	async deleteTuples(tuples: TupleKey[]): Promise<void> {
		const apiUrl = new URL(config.OPENFGA_API_URL);
		return withSpan("openfga deleteTuples", {
			"rpc.system": "http",
			"peer.service": "openfga",
			"server.address": apiUrl.hostname,
			"server.port": Number(apiUrl.port || (apiUrl.protocol === "https:" ? "443" : "80")),
			"network.peer.address": apiUrl.hostname,
			"fga.batch_size": tuples.length,
		}, async () => {
			externalServiceCalls.add(1, { "peer.service": "openfga", "rpc.method": "deleteTuples" });
			try {
				const BATCH_SIZE = 10;
				for (let i = 0; i < tuples.length; i += BATCH_SIZE) {
					const batch = tuples.slice(i, i + BATCH_SIZE);
					await this.client.write(
						{ deletes: batch },
						{ authorizationModelId: this.modelId },
					);
				}
				invalidatePermissionTuples(tuples);
				infoLogs(`deleteTuples succeeded count=${tuples.length}`, LogTypes.LOGS, "OpenFGA");
			} catch (err) {
				infoLogs(
					`deleteTuples failed count=${tuples.length}: ${FGAClient.errorMessage(err)}`,
					LogTypes.ERROR,
					"OpenFGA",
				);
				throw err;
			}
		}, SpanKind.CLIENT);
	}

	/**
	 * Write and delete tuples in a single transaction.
	 */
	async writeTx(req: ClientWriteRequest): Promise<void> {
		try {
			await this.client.write(req, { authorizationModelId: this.modelId });
			invalidatePermissionTuples([...(req.writes ?? []), ...(req.deletes ?? [])]);
			infoLogs(
				`writeTx succeeded writes=${req.writes?.length ?? 0} deletes=${req.deletes?.length ?? 0}`,
				LogTypes.LOGS,
				"OpenFGA",
			);
		} catch (err) {
			infoLogs(
				`writeTx failed writes=${req.writes?.length ?? 0} deletes=${req.deletes?.length ?? 0}: ${FGAClient.errorMessage(err)}`,
				LogTypes.ERROR,
				"OpenFGA",
			);
			throw err;
		}
	}

	/**
	 * List all objects of a given type that a user has a relation to.
	 */
	async listObjects(user: string, relation: string, type: string): Promise<string[]> {
		const apiUrl = new URL(config.OPENFGA_API_URL);
		return withSpan("openfga listObjects", {
			"rpc.system": "http",
			"peer.service": "openfga",
			"server.address": apiUrl.hostname,
			"server.port": Number(apiUrl.port || (apiUrl.protocol === "https:" ? "443" : "80")),
			"network.peer.address": apiUrl.hostname,
			"fga.relation": relation,
			"fga.object": type,
		}, async () => {
			externalServiceCalls.add(1, { "peer.service": "openfga", "rpc.method": "listObjects" });
			try {
				const { objects } = await this.client.listObjects({ user, relation, type });
				const result = objects ?? [];
				infoLogs(
					`listObjects succeeded user=${user} relation=${relation} type=${type} count=${result.length}`,
					LogTypes.LOGS,
					"OpenFGA",
				);
				return result;
			} catch (err) {
				infoLogs(
					`listObjects failed user=${user} relation=${relation} type=${type}: ${FGAClient.errorMessage(err)}`,
					LogTypes.ERROR,
					"OpenFGA",
				);
				throw err;
			}
		}, SpanKind.CLIENT);
	}

	/**
	 * Read tuples matching a partial tuple key.
	 * Useful for finding all tuples for a user/object.
	 */
	async readTuples(tupleKey: Partial<TupleKey>): Promise<TupleKey[]> {
		const apiUrl = new URL(config.OPENFGA_API_URL);
		return withSpan("openfga readTuples", {
			"rpc.system": "http",
			"peer.service": "openfga",
			"server.address": apiUrl.hostname,
			"server.port": Number(apiUrl.port || (apiUrl.protocol === "https:" ? "443" : "80")),
			"network.peer.address": apiUrl.hostname,
		}, async () => {
			externalServiceCalls.add(1, { "peer.service": "openfga", "rpc.method": "readTuples" });
			try {
				const response = await this.client.read(tupleKey as ClientReadRequest);
				const tuples = (response.tuples ?? []).map(t => t.key as TupleKey);
				infoLogs(`readTuples succeeded count=${tuples.length}`, LogTypes.LOGS, "OpenFGA");
				return tuples;
			} catch (err) {
				infoLogs(`readTuples failed: ${FGAClient.errorMessage(err)}`, LogTypes.ERROR, "OpenFGA");
				throw err;
			}
		}, SpanKind.CLIENT);
	}

	/**
	 * Health check - verify OpenFGA is reachable.
	 */
	async healthCheck(): Promise<boolean> {
		try {
			await this.client.readAuthorizationModels();
			infoLogs("OpenFGA reachable", LogTypes.LOGS, "OpenFGA");
			return true;
		} catch (err) {
			infoLogs(`OpenFGA unreachable: ${err}`, LogTypes.ERROR, "OpenFGA");
			return false;
		}
	}
}
