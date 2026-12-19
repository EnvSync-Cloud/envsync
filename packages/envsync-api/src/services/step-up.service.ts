import { randomUUID } from "node:crypto";

import { verifyDpopProof } from "@/helpers/dpop";
import { exchangeAuthorizationCode, publicTokenEndpoint } from "@/helpers/identity";
import { verifyJWTToken } from "@/helpers/jwt";
import { DB } from "@/libs/db";
import { AppError, ForbiddenError } from "@/libs/errors";
import infoLogs, { LogTypes } from "@/libs/logger";
import {
	createStepUpState,
	isStepUpState,
	requireBoundSessionKey,
	safeStepUpReturnPath,
	stepUpAuthorizeUrl,
	STEP_UP_ELEVATION_MS,
	STEP_UP_STATE_TTL_MS,
} from "@/services/step-up-auth";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import { config } from "@/utils/env";

type StepUpExchangeInput = {
	code: string;
	state: string;
	dpopProof: string;
};

function requireStepUpCaller(caller: TokenVaultCaller) {
	const directoryUserId = caller.directoryUserId ?? "";
	if (!caller.userId || !caller.orgId || !directoryUserId) {
		throw new AppError("Authentication is required.", 401, "AUTH_MISSING");
	}
	return {
		userId: caller.userId,
		orgId: caller.orgId,
		directoryUserId,
		sessionKey: requireBoundSessionKey(caller.deviceJkt),
	};
}

function assertAuthorizationCode(code: string) {
	if (!code || code.length > 2048 || /[\s\u0000-\u001f]/.test(code)) {
		throw new AppError("The step-up callback is missing a valid code.", 400, "STEP_UP_STATE_INVALID");
	}
}

function scopeIncludesStepUp(scope: unknown) {
	if (typeof scope !== "string") return false;
	return scope.split(/[\s+]+/).filter(part => part !== "").includes("step_up");
}

export class StepUpService {
	/** Store a single-use state and return the Atrium authorize URL that carries it. */
	public static async begin(caller: TokenVaultCaller, returnPath: unknown) {
		const identity = requireStepUpCaller(caller);
		const safeReturn = safeStepUpReturnPath(returnPath);
		const db = await DB.getInstance();
		const now = new Date();
		await db
			.deleteFrom("step_up_oauth_state")
			.where("user_id", "=", identity.userId)
			.where("org_id", "=", identity.orgId)
			.where("consumed_at", "is not", null)
			.execute();
		await db
			.deleteFrom("step_up_oauth_state")
			.where("user_id", "=", identity.userId)
			.where("org_id", "=", identity.orgId)
			.where("expires_at", "<=", now)
			.execute();
		await db
			.deleteFrom("step_up_elevation")
			.where("user_id", "=", identity.userId)
			.where("org_id", "=", identity.orgId)
			.where("elevated_until", "<=", now)
			.execute();

		const state = createStepUpState();
		await db
			.insertInto("step_up_oauth_state")
			.values({
				state,
				user_id: identity.userId,
				org_id: identity.orgId,
				directory_user_id: identity.directoryUserId,
				session_key: identity.sessionKey,
				return_path: safeReturn,
				created_at: now,
				expires_at: new Date(now.getTime() + STEP_UP_STATE_TTL_MS),
				consumed_at: null,
			})
			.execute();
		return {
			authorize_url: stepUpAuthorizeUrl(state),
			state,
			return_path: safeReturn,
		};
	}

	/**
	 * Exchange one stored step-up code for a 5-minute elevation bound to this
	 * user and session. A different user's login never elevates this session.
	 */
	public static async exchange(caller: TokenVaultCaller, input: StepUpExchangeInput) {
		const identity = requireStepUpCaller(caller);
		const state = input.state.trim();
		if (!isStepUpState(state)) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
		}
		assertAuthorizationCode(input.code.trim());
		const db = await DB.getInstance();
		const now = new Date();
		const pending = await db
			.selectFrom("step_up_oauth_state")
			.selectAll()
			.where("state", "=", state)
			.where("consumed_at", "is", null)
			.where("expires_at", ">", now)
			.executeTakeFirst();
		if (!pending) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
		}
		if (
			pending.user_id !== identity.userId ||
			pending.org_id !== identity.orgId ||
			pending.directory_user_id !== identity.directoryUserId ||
			pending.session_key !== identity.sessionKey
		) {
			await StepUpService.consume(state);
			throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
		}

		const dpopProof = input.dpopProof.trim();
		await verifyDpopProof({
			proof: dpopProof,
			method: "POST",
			url: publicTokenEndpoint(),
			expectedJkt: identity.sessionKey,
		});

		const consumed = await StepUpService.consume(state);
		if (!consumed) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
		}

		try {
			const tokens = await exchangeAuthorizationCode(
				input.code.trim(),
				config.ATRIUM_WEB_CALLBACK_URL,
				config.ATRIUM_WEB_CLIENT_ID,
				config.ATRIUM_WEB_CLIENT_SECRET,
				dpopProof || undefined,
			);
			if (!tokens.access_token) {
				throw new Error("step-up token missing");
			}
			const verified = await verifyJWTToken(tokens.access_token);
			const claims = verified as Record<string, unknown>;
			const sub = typeof claims.sub === "string" ? claims.sub : "";
			if (!sub || sub !== identity.directoryUserId || sub !== pending.directory_user_id) {
				throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
			}
			const tokenClient = typeof claims.client_id === "string" ? claims.client_id : "";
			if (tokenClient !== config.ATRIUM_WEB_CLIENT_ID) {
				throw new ForbiddenError("The step-up login used a different client.", "STEP_UP_CLIENT_MISMATCH");
			}
			if (!scopeIncludesStepUp(claims.scope)) {
				throw new ForbiddenError("The step-up login did not include the step_up scope.", "STEP_UP_SCOPE_MISSING");
			}

			const elevatedUntil = new Date(Date.now() + STEP_UP_ELEVATION_MS);
			await db.transaction().execute(async trx => {
				await trx
					.deleteFrom("step_up_elevation")
					.where("user_id", "=", identity.userId)
					.where("org_id", "=", identity.orgId)
					.where("directory_user_id", "=", identity.directoryUserId)
					.where("session_key", "=", identity.sessionKey)
					.execute();
				await trx
					.insertInto("step_up_elevation")
					.values({
						id: randomUUID(),
						user_id: identity.userId,
						org_id: identity.orgId,
						directory_user_id: identity.directoryUserId,
						session_key: identity.sessionKey,
						elevated_until: elevatedUntil,
						created_at: new Date(),
					})
					.execute();
			});
			return {
				elevated_until: elevatedUntil.toISOString(),
				return_path: safeStepUpReturnPath(pending.return_path),
			};
		} catch (error) {
			if (error instanceof AppError) throw error;
			infoLogs("step-up code exchange failed", LogTypes.ERROR, "StepUpService");
			throw new AppError("Step-up could not be completed.", 401, "STEP_UP_EXCHANGE_FAILED");
		}
	}

	/**
	 * Live browser elevation for this user and device, when the JWT has none.
	 * An empty binding is rejected so a row stored with `session_key = ""`
	 * cannot be inherited by another unbound credential.
	 */
	public static async liveElevation(input: {
		userId: string;
		orgId: string;
		directoryUserId: string;
		sessionKey: string | null | undefined;
	}): Promise<Date | null> {
		const sessionKey = requireBoundSessionKey(input.sessionKey);
		const db = await DB.getInstance();
		const row = await db
			.selectFrom("step_up_elevation")
			.select("elevated_until")
			.where("user_id", "=", input.userId)
			.where("org_id", "=", input.orgId)
			.where("directory_user_id", "=", input.directoryUserId)
			.where("session_key", "=", sessionKey)
			.where("session_key", "!=", "")
			.where("elevated_until", ">", new Date())
			.orderBy("elevated_until", "desc")
			.executeTakeFirst();
		return row?.elevated_until ?? null;
	}

	/** Single use. A concurrent exchange sees no row and fails closed. */
	private static async consume(state: string) {
		const db = await DB.getInstance();
		const now = new Date();
		const row = await db
			.updateTable("step_up_oauth_state")
			.set({ consumed_at: now })
			.where("state", "=", state)
			.where("consumed_at", "is", null)
			.where("expires_at", ">", now)
			.returningAll()
			.executeTakeFirst();
		return row ?? null;
	}
}
