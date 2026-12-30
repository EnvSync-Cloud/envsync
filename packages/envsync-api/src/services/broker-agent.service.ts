import { randomUUID } from "node:crypto";

import { sql, type SqlBool } from "kysely";

import { AppError, ForbiddenError, NotFoundError, ValidationError } from "@/libs/errors";
import { DB } from "@/libs/db";
import { SessionDeviceService } from "@/services/session-device.service";
import { StepUpService, type CliStepUpChallenge } from "@/services/step-up.service";
import {
	canonicalizePath,
	MachineIdentityService,
	normalizeDeviceKey,
	sha256Hex,
	type MachineIdentityRow,
} from "@/services/machine-identity.service";
import { evaluatePolicies, type PolicyTarget } from "@/services/machine-policy.service";
import { TokenVaultService, type TokenVaultCaller } from "@/services/token-vault.service";
import { config } from "@/utils/env";

const BROKER_SESSION_MS = 15 * 60 * 1000;

export class BrokerStepUpRequiredError extends ForbiddenError {
	readonly authorizeUrl: string;
	readonly challenge: CliStepUpChallenge;

	constructor(challenge: CliStepUpChallenge) {
		super("Step-up authentication is required.", "STEP_UP_REQUIRED");
		this.authorizeUrl = challenge.authorize_url;
		this.challenge = challenge;
	}
}

export class BrokerAgentError extends AppError {
	readonly reason: string;

	constructor(message: string, status: 401 | 403, code: string, reason = "") {
		super(message, status, code);
		this.reason = reason;
	}
}

export type BrokerGrant = {
	identity: MachineIdentityRow;
	target: PolicyTarget;
	reason: string;
};

function isCliDpop(caller: TokenVaultCaller) {
	return caller.clientId === config.ATRIUM_CLI_CLIENT_ID && Boolean(caller.deviceJkt);
}

export function isCliDpopCaller(caller: TokenVaultCaller) {
	return isCliDpop(caller);
}

function dpopHash(jkt: string) {
	return sha256Hex(`dpop:${jkt}`);
}

async function treeOf(orgId: string, name: string) {
	const db = await DB.getInstance();
	const tree = await db
		.selectFrom("token_vault_access")
		.selectAll()
		.where("org_id", "=", orgId)
		.where("name", "=", name)
		.executeTakeFirst();
	if (!tree) throw new NotFoundError("Access tree", name);
	return tree;
}

async function dbDevice(directoryUserId: string, jkt: string) {
	const db = await DB.getInstance();
	return db
		.selectFrom("session_devices")
		.select(["label", "approval_status"])
		.where("directory_user_id", "=", directoryUserId)
		.where("jkt", "=", jkt)
		.where("revoked_at", "is", null)
		.executeTakeFirst();
}

async function audit(
	identity: MachineIdentityRow,
	target: PolicyTarget,
	decision: "allow" | "deny",
	reason: string,
) {
	await MachineIdentityService.writeAudit({
		org_id: identity.org_id,
		identity_id: identity.id,
		client_id: identity.client_id,
		project_id: target.project_id,
		env_id: target.env_id,
		path: target.path,
		action: target.action === "inject" ? "machine_identity_inject" : "machine_identity_read",
		decision,
		reason,
	});
}

export class BrokerAgentService {
	public static async open(caller: TokenVaultCaller, accessName: string, deviceKey: string) {
		if (caller.clientId !== config.ATRIUM_CLI_CLIENT_ID || !caller.deviceJkt) {
			throw new BrokerAgentError(
				"Broker agents are opened from the EnvSync CLI.",
				403,
				"BROKER_CLIENT_REQUIRED",
			);
		}
		const directoryUserId = caller.directoryUserId ?? "";
		if (!caller.userId || !caller.orgId || !directoryUserId) {
			throw new AppError("Authentication is required.", 401, "AUTH_MISSING");
		}
		const name = accessName.trim();
		if (!name || name.length > 80) {
			throw new ValidationError("An access tree name is required.", "ACCESS_TREE_INVALID");
		}
		const sessionDevice = await dbDevice(directoryUserId, caller.deviceJkt);
		if (!sessionDevice) {
			await SessionDeviceService.assertApproved(directoryUserId, caller.deviceJkt);
		} else if (sessionDevice.approval_status !== "active") {
			throw new AppError("This device is waiting for approval.", 401, "DPOP_DEVICE_PENDING");
		}
		await TokenVaultService.assertEnabled(caller.orgId);
		const allowed = await TokenVaultService.userHasPermission(
			caller.userId,
			caller.orgId,
			"configure_token_vault",
		);
		if (!allowed) {
			throw new ForbiddenError(
				"Reading integration secrets requires a manager-level role.",
				"ACCESS_MANAGER_ROLE_REQUIRED",
			);
		}
		const tree = await treeOf(caller.orgId, name);
		if (tree.step_up_required) {
			const elevated = caller.elevatedUntil && caller.elevatedUntil.getTime() > Date.now();
			if (!elevated) {
				// envsync-cli has no redirect URI. The device-code challenge is bound
				// to this DPoP key; the browser callback cannot complete it.
				const started = await StepUpService.beginCli(caller);
				throw new BrokerStepUpRequiredError(started);
			}
		}

		const device = normalizeDeviceKey(deviceKey);
		const now = new Date();
		const expiresAt = new Date(now.getTime() + BROKER_SESSION_MS);
		const label = sessionDevice?.label?.trim().slice(0, 80) || "CLI";
		const db = await DB.getInstance();
		const shared = {
			name: label,
			device_key: device.spki,
			device_key_hint: caller.deviceJkt.slice(0, 8),
			token_hash: dpopHash(caller.deviceJkt),
			token_expires_at: expiresAt,
			token_lifetime_seconds: BROKER_SESSION_MS / 1000,
			status: "active" as const,
			revoked_at: null,
			revoked_by: null,
			updated_at: now,
		};

		// One statement, so two broker starts racing on the same device and tree
		// cannot both miss the row and collide on the partial unique index
		// machine_identity_dpop_device_tree (org_id, device_key_hash, access_name)
		// WHERE credential = 'dpop'. The conflict target repeats that predicate
		// so Postgres infers the partial index.
		//
		// The update WHERE leaves a revoked row untouched. Clearing status or
		// revoked_at here would undo MachineIdentityService.revoke. A suppressed
		// update returns no row.
		const row = await db
			.insertInto("machine_identity")
			.values({
				id: randomUUID(),
				org_id: caller.orgId,
				kind: "agent",
				client_id: randomUUID(),
				device_key_hash: caller.deviceJkt,
				credential: "dpop",
				access_name: name,
				created_by: caller.userId,
				created_at: now,
				...shared,
			})
			.onConflict(oc =>
				oc
					.columns(["org_id", "device_key_hash", "access_name"])
					.where("credential", "=", "dpop")
					.doUpdateSet(shared)
					.where(
						sql<SqlBool>`machine_identity.status <> 'revoked' and machine_identity.revoked_at is null`,
					),
			)
			.returningAll()
			.executeTakeFirst();

		if (!row) {
			throw new BrokerAgentError(
				"Machine identity is revoked.",
				401,
				"MACHINE_IDENTITY_REVOKED",
				"revoked",
			);
		}

		await MachineIdentityService.writeAudit({
			org_id: caller.orgId,
			identity_id: row.id,
			client_id: row.client_id,
			action: "machine_identity_created",
			decision: "allow",
			reason: "broker_session_started",
		});

		return {
			id: row.id,
			name: row.name,
			expires_at: row.token_expires_at,
		};
	}

	/**
	 * CLI DPoP calls are the 15-minute broker agent for this tree.
	 * No row is 403. Expired and revoked are 401. Zero policies deny
	 * (`no_policies`), matching miv1 evaluatePolicies. A browser caller is
	 * not handled here.
	 */
	public static async authorize(
		caller: TokenVaultCaller,
		treeName: string,
		action: "read" | "inject",
		rawPath: string,
	): Promise<BrokerGrant> {
		const deviceJkt = caller.deviceJkt;
		if (!isCliDpop(caller) || !deviceJkt) {
			throw new BrokerAgentError(
				"This call is not a CLI broker session.",
				403,
				"BROKER_CLIENT_REQUIRED",
			);
		}
		const path = canonicalizePath(rawPath || "/");
		if (!path) {
			throw new ValidationError("path is invalid.", "MACHINE_POLICY_PATH_INVALID");
		}
		const tree = await treeOf(caller.orgId, treeName);
		const db = await DB.getInstance();
		const identity = await db
			.selectFrom("machine_identity")
			.selectAll()
			.where("org_id", "=", caller.orgId)
			.where("credential", "=", "dpop")
			.where("device_key_hash", "=", deviceJkt)
			.where("access_name", "=", treeName)
			.executeTakeFirst();
		const target: PolicyTarget = {
			project_id: tree.app_id ?? "",
			env_id: tree.env_type_id ?? "*",
			path,
			action,
		};
		if (!identity) {
			throw new BrokerAgentError(
				"This access tree has no broker agent session.",
				403,
				"BROKER_SESSION_REQUIRED",
				"no_broker_session",
			);
		}
		if (identity.status !== "active") {
			await audit(identity, target, "deny", "revoked");
			throw new BrokerAgentError(
				"Machine identity is revoked.",
				401,
				"MACHINE_IDENTITY_REVOKED",
				"revoked",
			);
		}
		if (identity.token_expires_at.getTime() <= Date.now()) {
			await audit(identity, target, "deny", "expired");
			throw new BrokerAgentError(
				"Machine identity token expired.",
				401,
				"MACHINE_TOKEN_EXPIRED",
				"expired",
			);
		}
		const policies = await db
			.selectFrom("machine_identity_policy")
			.selectAll()
			.where("identity_id", "=", identity.id)
			.where("org_id", "=", identity.org_id)
			.execute();
		if (policies.length === 0) {
			await audit(identity, target, "deny", "no_policies");
			throw new BrokerAgentError(
				action === "inject"
					? "This machine identity may not inject here."
					: "This machine identity may not read here.",
				403,
				"MACHINE_POLICY_DENIED",
				"no_policies",
			);
		}
		if (!tree.app_id) {
			await audit(identity, target, "deny", "tree_unscoped");
			throw new BrokerAgentError(
				action === "inject"
					? "This machine identity may not inject here."
					: "This machine identity may not read here.",
				403,
				"MACHINE_POLICY_DENIED",
				"tree_unscoped",
			);
		}
		const decision = evaluatePolicies(policies, target);
		if (!decision.allowed) {
			await audit(identity, target, "deny", decision.reason);
			throw new BrokerAgentError(
				action === "inject"
					? "This machine identity may not inject here."
					: "This machine identity may not read here.",
				403,
				"MACHINE_POLICY_DENIED",
				decision.reason,
			);
		}
		return { identity, target, reason: decision.reason };
	}

	public static async auditGrant(grant: BrokerGrant, decision: "allow" | "deny", reason: string) {
		await audit(grant.identity, grant.target, decision, reason);
	}
}
