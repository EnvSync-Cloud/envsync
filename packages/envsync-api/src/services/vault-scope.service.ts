import { DB } from "@/libs/db";
import { ForbiddenError, NotFoundError } from "@/libs/errors";
import { FGAClient } from "@/libs/openfga";
import { AuthorizationService } from "@/services/authorization.service";

/** GPG private keys use this vault scope. It is not a project id. */
export const GPG_VAULT_SCOPE_ID = "gpg";

export const VAULT_SCOPE_DENIED = "VAULT_SCOPE_DENIED";

const SYSTEM_ACTOR = "system";

const DENIED_MESSAGE = "You do not have access to this project's vault.";

const ORG_VAULT_RELATIONS = ["can_view", "can_edit", "admin", "master"] as const;

export function isVaultScopeDenied(error: unknown): boolean {
	return error instanceof ForbiddenError && error.code === VAULT_SCOPE_DENIED;
}

function denyVaultScope(): never {
	throw new ForbiddenError(DENIED_MESSAGE, VAULT_SCOPE_DENIED);
}

function orgRelationChecks(orgId: string) {
	return ORG_VAULT_RELATIONS.map(relation => ({
		relation,
		objectType: "org" as const,
		objectId: orgId,
	}));
}

function orgRelationAllowed(results: Map<string, boolean>, orgId: string): boolean {
	return ORG_VAULT_RELATIONS.some(relation => results.get(`${relation}:org:${orgId}`) === true);
}

async function appHasOrgLink(appId: string): Promise<boolean> {
	const fga = await FGAClient.getInstance();
	const tuples = await fga.readTuples({ relation: "org", object: `app:${appId}` });
	return tuples.length > 0;
}

/**
 * Stop a member vault call before getVaultSessionToken mints an org session.
 * Project calls need app can_view. When the app has no structural org tuple,
 * org vault permission still allows that member's own projects. Scheduled
 * rotation uses the system actor and is not a member scope.
 */
export async function assertMemberVaultScope(
	userId: string,
	orgId: string,
	appId: string,
): Promise<void> {
	if (userId === SYSTEM_ACTOR) return;

	if (appId === GPG_VAULT_SCOPE_ID) {
		const results = await AuthorizationService.batchCheck(userId, [
			{ relation: "can_manage_gpg_keys", objectType: "org", objectId: orgId },
			...orgRelationChecks(orgId),
		]);
		const manageGpg = results.get(`can_manage_gpg_keys:org:${orgId}`) === true;
		if (!manageGpg && !orgRelationAllowed(results, orgId)) {
			denyVaultScope();
		}
		return;
	}

	const db = await DB.getInstance();
	const app = await db
		.selectFrom("app")
		.select(["id", "org_id"])
		.where("id", "=", appId)
		.executeTakeFirst();
	if (!app) {
		throw new NotFoundError("App", appId);
	}
	if (app.org_id !== orgId) {
		denyVaultScope();
	}

	const results = await AuthorizationService.batchCheck(userId, [
		{ relation: "can_view", objectType: "app", objectId: appId, orgId },
		...orgRelationChecks(orgId),
	]);
	if (results.get(`can_view:app:${appId}`) === true) {
		return;
	}

	if (!(await appHasOrgLink(appId)) && orgRelationAllowed(results, orgId)) {
		return;
	}

	denyVaultScope();
}
