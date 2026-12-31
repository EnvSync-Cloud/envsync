import { v4 as uuidv4 } from "uuid";

import { smartEncrypt } from "@/helpers/key-store";
import { DB } from "@/libs/db";
import { BusinessRuleError, ForbiddenError, ValidationError, orNotFound } from "@/libs/errors";
import { AppService } from "@/services/app.service";
import { AuthorizationService } from "@/services/authorization.service";
import { applyChangeRequestItems } from "@/services/change_request_apply";
import {
	openChangeRequestValues,
	sealChangeRequestValues,
} from "@/services/change_request_crypto";
import { EnvService } from "@/services/env.service";
import { EnvTypeService } from "@/services/env_type.service";
import { SecretService } from "@/services/secret.service";
import { PlanLimitService } from "@/services/plan_limit.service";

type ChangeOperation = "CREATE" | "UPDATE" | "DELETE";

type EnvItemInput = {
	key: string;
	operation: ChangeOperation;
	proposed_value?: string | null;
};

type SecretItemInput = {
	key: string;
	operation: ChangeOperation;
	proposed_value?: string | null;
};

function hasAnyItems(envs?: EnvItemInput[], secrets?: SecretItemInput[]) {
	return (envs?.length ?? 0) > 0 || (secrets?.length ?? 0) > 0;
}

export class ChangeRequestService {
	public static createDirect = async ({
		org_id,
		app_id,
		target_env_type_id,
		requested_by_user_id,
		title,
		message,
		envs,
		secrets,
	}: {
		org_id: string;
		app_id: string;
		target_env_type_id: string;
		requested_by_user_id: string;
		title: string;
		message: string;
		envs?: EnvItemInput[];
		secrets?: SecretItemInput[];
	}) => {
		if (!hasAnyItems(envs, secrets)) {
			throw new ValidationError("At least one env or secret change is required.");
		}
		await PlanLimitService.assertFeature(org_id, "change_requests");

		const targetEnvType = await EnvTypeService.getEnvType(target_env_type_id);
		if (targetEnvType.org_id !== org_id || targetEnvType.app_id !== app_id) {
			throw new BusinessRuleError("Target environment type does not belong to the app.", 403);
		}
		if (!targetEnvType.is_protected) {
			throw new BusinessRuleError("Direct change requests are only required for protected environments.");
		}

		const orgPermissions = await AuthorizationService.getUserOrgPermissions(requested_by_user_id, org_id);
		if (!(orgPermissions.can_edit || orgPermissions.is_admin || orgPermissions.is_master)) {
			throw new BusinessRuleError("You do not have permission to create a change request.", 403);
		}

		const app = await AppService.getApp({ id: app_id });
		if ((secrets?.length ?? 0) > 0 && !app.public_key) {
			throw new BusinessRuleError("App public key is required to stage secret changes.");
		}
		const db = await DB.getInstance();
		const now = new Date();
		const changeRequestId = uuidv4();

		const envItems = await Promise.all(
			(envs ?? []).map(async (item) => {
				const existing = await EnvService.getEnv({
					key: item.key,
					env_type_id: target_env_type_id,
					app_id,
					org_id,
					user_id: requested_by_user_id,
				});
				const id = uuidv4();
				const sealed = await sealChangeRequestValues(
					{ orgId: org_id, appId: app_id, changeRequestId, itemId: id },
					{
						previous: existing?.value ?? null,
						proposed: item.operation === "DELETE" ? null : (item.proposed_value ?? ""),
					},
				);

				return {
					id,
					change_request_id: changeRequestId,
					key: item.key,
					previous_value: sealed.previous_value,
					proposed_value: sealed.proposed_value,
					operation: item.operation,
					created_at: now,
					updated_at: now,
				};
			}),
		);

		const secretItems = await Promise.all(
			(secrets ?? []).map(async (item) => {
				const existing = await SecretService.getSecret({
					key: item.key,
					env_type_id: target_env_type_id,
					app_id,
					org_id,
					user_id: requested_by_user_id,
				});
				const encryptedValue =
					item.operation === "DELETE"
						? null
						: smartEncrypt(item.proposed_value ?? "", app.public_key || "");
				const id = uuidv4();
				const sealed = await sealChangeRequestValues(
					{ orgId: org_id, appId: app_id, changeRequestId, itemId: id },
					{
						previous: existing?.value ?? null,
						proposed: encryptedValue,
					},
				);

				return {
					id,
					change_request_id: changeRequestId,
					key: item.key,
					previous_value: sealed.previous_value,
					proposed_value: sealed.proposed_value,
					operation: item.operation,
					created_at: now,
					updated_at: now,
				};
			}),
		);

		await db.transaction().execute(async (trx) => {
			await trx
				.insertInto("change_request")
				.values({
					id: changeRequestId,
					org_id,
					app_id,
					request_kind: "direct",
					source_env_type_id: null,
					target_env_type_id,
					status: "pending",
					title,
					message,
					requested_by_user_id,
					reviewed_by_user_id: null,
					reviewed_at: null,
					applied_at: null,
					rejection_reason: null,
					created_at: now,
					updated_at: now,
				})
				.execute();

			if (envItems.length > 0) {
				await trx.insertInto("change_request_env_item").values(envItems).execute();
			}
			if (secretItems.length > 0) {
				await trx.insertInto("change_request_secret_item").values(secretItems).execute();
			}
		});

		return this.getChangeRequest(changeRequestId, org_id);
	};

	public static createCertificateOp = async ({
		org_id,
		app_id,
		target_env_type_id,
		requested_by_user_id,
		operation,
		payload,
	}: {
		org_id: string;
		app_id: string;
		target_env_type_id: string;
		requested_by_user_id: string;
		operation: string;
		payload: Record<string, unknown>;
	}) => {
		const db = await DB.getInstance();
		const now = new Date();
		const changeRequestId = uuidv4();
		await db
			.insertInto("change_request")
			.values({
				id: changeRequestId,
				org_id,
				app_id,
				request_kind: "certificate",
				source_env_type_id: null,
				target_env_type_id,
				status: "pending",
				title: `Certificate ${operation}`,
				message: JSON.stringify({ operation, payload }),
				requested_by_user_id,
				reviewed_by_user_id: null,
				reviewed_at: null,
				applied_at: null,
				rejection_reason: null,
				created_at: now,
				updated_at: now,
			})
			.execute();
		return this.getChangeRequest(changeRequestId, org_id);
	};

	public static createPromotion = async ({
		org_id,
		app_id,
		source_env_type_id,
		target_env_type_id,
		requested_by_user_id,
		title,
		message,
	}: {
		org_id: string;
		app_id: string;
		source_env_type_id: string;
		target_env_type_id: string;
		requested_by_user_id: string;
		title: string;
		message: string;
	}) => {
		if (source_env_type_id === target_env_type_id) {
			throw new ValidationError("Source and target environments must be different.");
		}
		await PlanLimitService.assertFeature(org_id, "change_requests");

		const [sourceEnvType, targetEnvType] = await Promise.all([
			EnvTypeService.getEnvType(source_env_type_id),
			EnvTypeService.getEnvType(target_env_type_id),
		]);
		if (sourceEnvType.org_id !== org_id || sourceEnvType.app_id !== app_id) {
			throw new BusinessRuleError("Source environment type does not belong to the app.", 403);
		}
		if (targetEnvType.org_id !== org_id || targetEnvType.app_id !== app_id) {
			throw new BusinessRuleError("Target environment type does not belong to the app.", 403);
		}
		if (!targetEnvType.is_protected) {
			throw new BusinessRuleError("Promotion requests in this pass target protected environments only.");
		}

		const orgPermissions = await AuthorizationService.getUserOrgPermissions(requested_by_user_id, org_id);
		if (!(orgPermissions.can_edit || orgPermissions.is_admin || orgPermissions.is_master)) {
			throw new BusinessRuleError("You do not have permission to create a promotion request.", 403);
		}

		const app = await AppService.getApp({ id: app_id });
		const [envs, secrets] = await Promise.all([
			EnvService.getAllEnv({
				app_id,
				org_id,
				env_type_id: source_env_type_id,
				user_id: requested_by_user_id,
			}),
			SecretService.getAllSecret({
				app_id,
				org_id,
				env_type_id: source_env_type_id,
				user_id: requested_by_user_id,
			}),
		]);
		if (secrets.length > 0 && !app.public_key) {
			throw new BusinessRuleError("App public key is required to snapshot secret promotions.");
		}

		const db = await DB.getInstance();
		const now = new Date();
		const changeRequestId = uuidv4();
		const sealRef = (itemId: string) => ({
			orgId: org_id,
			appId: app_id,
			changeRequestId,
			itemId,
		});
		const envRows = await Promise.all(
			envs.map(async (item) => {
				const id = uuidv4();
				const sealed = await sealChangeRequestValues(sealRef(id), {
					previous: null,
					proposed: item.value,
				});
				return {
					id,
					change_request_id: changeRequestId,
					key: item.key,
					previous_value: sealed.previous_value,
					proposed_value: sealed.proposed_value,
					operation: "UPDATE" as const,
					created_at: now,
					updated_at: now,
				};
			}),
		);
		const secretRows = await Promise.all(
			secrets.map(async (item) => {
				const id = uuidv4();
				const sealed = await sealChangeRequestValues(sealRef(id), {
					previous: null,
					proposed: item.value,
				});
				return {
					id,
					change_request_id: changeRequestId,
					key: item.key,
					previous_value: sealed.previous_value,
					proposed_value: sealed.proposed_value,
					operation: "UPDATE" as const,
					created_at: now,
					updated_at: now,
				};
			}),
		);

		await db.transaction().execute(async (trx) => {
			await trx
				.insertInto("change_request")
				.values({
					id: changeRequestId,
					org_id,
					app_id,
					request_kind: "promotion",
					source_env_type_id,
					target_env_type_id,
					status: "pending",
					title,
					message,
					requested_by_user_id,
					created_at: now,
					updated_at: now,
				})
				.execute();

			if (envRows.length > 0) {
				await trx.insertInto("change_request_env_item").values(envRows).execute();
			}
			if (secretRows.length > 0) {
				await trx.insertInto("change_request_secret_item").values(secretRows).execute();
			}
		});

		return this.getChangeRequest(changeRequestId, org_id);
	};

	/**
	 * The requests this member may read. A route guard on the organization can't decide it: access may
	 * be granted on one project or environment, and requesters keep sight of what they asked for.
	 */
	private static async readableBy<
		T extends { requested_by_user_id: string; target_env_type_id: string },
	>(user_id: string, org_id: string, requests: T[]): Promise<T[]> {
		if (await AuthorizationService.check(user_id, "can_view", "org", org_id)) return requests;

		const others = requests.filter(request => request.requested_by_user_id !== user_id);
		const envTypeIds = [...new Set(others.map(request => request.target_env_type_id))];
		const viewable = await AuthorizationService.batchCheck(
			user_id,
			envTypeIds.map(objectId => ({
				relation: "can_view",
				objectType: "env_type",
				objectId,
				orgId: org_id,
			})),
		);
		return requests.filter(
			request =>
				request.requested_by_user_id === user_id ||
				viewable.get(`can_view:env_type:${request.target_env_type_id}`) === true,
		);
	}

	/** Names what each request changes. The values are only in the answer for a single request. */
	public static listChangeRequests = async ({
		org_id,
		user_id,
		status,
		app_id,
	}: {
		org_id: string;
		user_id: string;
		status?: string;
		app_id?: string;
	}) => {
		const db = await DB.getInstance();
		let query = db
			.selectFrom("change_request")
			.selectAll()
			.where("org_id", "=", org_id)
			.orderBy("created_at", "desc");

		if (status) {
			query = query.where("status", "=", status as never);
		}
		if (app_id) {
			query = query.where("app_id", "=", app_id);
		}

		const requests = await this.readableBy(user_id, org_id, await query.execute());
		if (requests.length === 0) return [];

		const ids = requests.map(request => request.id);
		const itemsIn = (table: "change_request_env_item" | "change_request_secret_item") =>
			db
				.selectFrom(table)
				.select(["id", "change_request_id", "key", "operation", "created_at", "updated_at"])
				.where("change_request_id", "in", ids)
				.orderBy("created_at", "asc")
				.execute();
		const [envItems, secretItems] = await Promise.all([
			itemsIn("change_request_env_item"),
			itemsIn("change_request_secret_item"),
		]);
		const envItemsOf = Map.groupBy(envItems, item => item.change_request_id);
		const secretItemsOf = Map.groupBy(secretItems, item => item.change_request_id);

		return requests.map(request => {
			const env_items = envItemsOf.get(request.id) ?? [];
			const secret_items = secretItemsOf.get(request.id) ?? [];
			return {
				...request,
				env_items,
				secret_items,
				env_item_count: env_items.length,
				secret_item_count: secret_items.length,
			};
		});
	};

	/** One request for a member who asked to read it. Checked before any value is decrypted. */
	public static readChangeRequest = async (id: string, org_id: string, user_id: string) => {
		const db = await DB.getInstance();
		const request = await orNotFound(
			db
				.selectFrom("change_request")
				.select(["requested_by_user_id", "target_env_type_id"])
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow(),
			"Change request",
			id,
		);
		const [readable] = await this.readableBy(user_id, org_id, [request]);
		if (!readable) {
			throw new ForbiddenError("You do not have permission to view this change request.");
		}
		return this.getChangeRequest(id, org_id);
	};

	public static getChangeRequest = async (id: string, org_id: string) => {
		const db = await DB.getInstance();
		const request = await orNotFound(
			db
				.selectFrom("change_request")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow(),
			"Change request",
			id,
		);

		const [envItems, secretItems] = await Promise.all([
			db
				.selectFrom("change_request_env_item")
				.selectAll()
				.where("change_request_id", "=", id)
				.orderBy("created_at", "asc")
				.execute(),
			db
				.selectFrom("change_request_secret_item")
				.selectAll()
				.where("change_request_id", "=", id)
				.orderBy("created_at", "asc")
				.execute(),
		]);

		const valueRef = (itemId: string) => ({
			orgId: org_id,
			appId: request.app_id,
			changeRequestId: request.id,
			itemId,
		});
		const openedEnvItems = await Promise.all(
			envItems.map(async (item) => {
				const opened = await openChangeRequestValues(valueRef(item.id), {
					previous: item.previous_value,
					proposed: item.proposed_value,
				});
				return {
					...item,
					previous_value: opened.previous_value,
					proposed_value: opened.proposed_value,
				};
			}),
		);

		return {
			...request,
			env_items: openedEnvItems,
			secret_items: secretItems.map((item) => ({
				...item,
				previous_value: item.previous_value ? "[redacted]" : null,
				proposed_value: item.proposed_value ? "[redacted]" : null,
			})),
			env_item_count: envItems.length,
			secret_item_count: secretItems.length,
		};
	};

	public static approveChangeRequest = async ({
		id,
		org_id,
		reviewer_user_id,
	}: {
		id: string;
		org_id: string;
		reviewer_user_id: string;
	}) => {
		const db = await DB.getInstance();
		const request = await orNotFound(
			db
				.selectFrom("change_request")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow(),
			"Change request",
			id,
		);

		if (!["pending", "failed"].includes(request.status)) {
			throw new BusinessRuleError("Only pending or failed requests can be approved.");
		}
		await this.assertReviewer(request, reviewer_user_id);

		const claimTime = new Date();
		const claimed = await db
			.updateTable("change_request")
			.set({
				status: "applying",
				reviewed_by_user_id: reviewer_user_id,
				reviewed_at: claimTime,
				updated_at: claimTime,
			})
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.where((eb) =>
				eb.or([
					eb.and([
						eb("status", "=", "pending"),
						eb.or([
							eb("reviewed_by_user_id", "is", null),
							eb("reviewed_by_user_id", "=", reviewer_user_id),
						]),
					]),
					eb("status", "=", "failed"),
				]),
			)
			.returning("id")
			.executeTakeFirst();
		if (!claimed) {
			throw new BusinessRuleError("This change request is no longer pending.");
		}

		const [envItems, secretItems] = await Promise.all([
			db
				.selectFrom("change_request_env_item")
				.selectAll()
				.where("change_request_id", "=", id)
				.orderBy("created_at", "asc")
				.execute(),
			db
				.selectFrom("change_request_secret_item")
				.selectAll()
				.where("change_request_id", "=", id)
				.orderBy("created_at", "asc")
				.execute(),
		]);

		try {
			await applyChangeRequestItems({
				request,
				envItems,
				secretItems,
				reviewer_user_id,
			});

			const now = new Date();
			const approved = await db
				.updateTable("change_request")
				.set({
					status: "approved",
					reviewed_by_user_id: reviewer_user_id,
					reviewed_at: now,
					applied_at: now,
					updated_at: now,
				})
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.where("status", "=", "applying")
				.where("reviewed_by_user_id", "=", reviewer_user_id)
				.returning("id")
				.executeTakeFirst();
			if (!approved) {
				throw new BusinessRuleError("This change request is no longer pending.");
			}
		} catch (err) {
			await db
				.updateTable("change_request")
				.set({
					status: "failed",
					updated_at: new Date(),
				})
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.where("status", "=", "applying")
				.where("reviewed_by_user_id", "=", reviewer_user_id)
				.execute();
			throw err;
		}

		return this.getChangeRequest(id, org_id);
	};

	public static rejectChangeRequest = async ({
		id,
		org_id,
		reviewer_user_id,
		rejection_reason,
	}: {
		id: string;
		org_id: string;
		reviewer_user_id: string;
		rejection_reason: string;
	}) => {
		const db = await DB.getInstance();
		const request = await this.getPendingForReview(id, org_id, reviewer_user_id);
		const now = new Date();

		const rejected = await db
			.updateTable("change_request")
			.set({
				status: "rejected",
				reviewed_by_user_id: reviewer_user_id,
				reviewed_at: now,
				rejection_reason,
				updated_at: now,
			})
			.where("id", "=", request.id)
			.where("org_id", "=", org_id)
			.where("status", "=", "pending")
			.where(eb =>
				eb.or([
					eb("reviewed_by_user_id", "is", null),
					eb("reviewed_by_user_id", "=", reviewer_user_id),
				]),
			)
			.returning("id")
			.executeTakeFirst();
		if (!rejected) {
			throw new BusinessRuleError("This change request is no longer pending.");
		}

		return this.getChangeRequest(id, org_id);
	};

	public static cancelChangeRequest = async ({
		id,
		org_id,
		requester_user_id,
	}: {
		id: string;
		org_id: string;
		requester_user_id: string;
	}) => {
		const db = await DB.getInstance();
		const request = await orNotFound(
			db
				.selectFrom("change_request")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow(),
			"Change request",
			id,
		);
		if (request.status !== "pending") {
			throw new BusinessRuleError("Only pending requests can be cancelled.");
		}
		if (request.requested_by_user_id !== requester_user_id) {
			throw new BusinessRuleError("Only the requester can cancel this change request.", 403);
		}

		const cancelled = await db
			.updateTable("change_request")
			.set({
				status: "cancelled",
				updated_at: new Date(),
			})
			.where("id", "=", id)
			.where("org_id", "=", org_id)
			.where("status", "=", "pending")
			.where("reviewed_by_user_id", "is", null)
			.returning("id")
			.executeTakeFirst();
		if (!cancelled) {
			throw new BusinessRuleError("This change request is no longer pending.");
		}

		return this.getChangeRequest(id, org_id);
	};

	private static async getPendingForReview(id: string, org_id: string, reviewer_user_id: string) {
		const db = await DB.getInstance();
		const request = await orNotFound(
			db
				.selectFrom("change_request")
				.selectAll()
				.where("id", "=", id)
				.where("org_id", "=", org_id)
				.executeTakeFirstOrThrow(),
			"Change request",
			id,
		);
		if (request.status !== "pending") {
			throw new BusinessRuleError("Only pending requests can be reviewed.");
		}
		await this.assertReviewer(request, reviewer_user_id, "review");
		return request;
	}

	private static async assertReviewer(
		request: { requested_by_user_id: string; org_id: string; target_env_type_id: string },
		reviewer_user_id: string,
		verb: "approve" | "review" = "approve",
	) {
		if (request.requested_by_user_id === reviewer_user_id) {
			const results = await AuthorizationService.batchCheck(reviewer_user_id, [
				{ relation: "admin", objectType: "org", objectId: request.org_id },
				{ relation: "master", objectType: "org", objectId: request.org_id },
			]);
			const isAdmin = results.get(`admin:org:${request.org_id}`) === true;
			const isMaster = results.get(`master:org:${request.org_id}`) === true;
			if (!isAdmin && !isMaster) {
				throw new BusinessRuleError(`Requesters cannot ${verb} their own change request.`, 403);
			}
		}
		const canApprove = await AuthorizationService.check(
			reviewer_user_id,
			"can_manage_protected",
			"env_type",
			request.target_env_type_id,
			request.org_id,
		);
		if (!canApprove) {
			throw new BusinessRuleError(`You do not have permission to ${verb} this change request.`, 403);
		}
	}
}
