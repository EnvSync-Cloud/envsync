import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import { confirmationThumbprint, verifyDpopProof } from "@/helpers/dpop";
import {
	exchangeAuthorizationCode,
	publicTokenEndpoint,
	startCliStepUpDeviceAuthorization,
} from "@/helpers/identity";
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
	STEP_UP_RETURN_PATH,
	STEP_UP_STATE_TTL_MS,
} from "@/services/step-up-auth";
import type { TokenVaultCaller } from "@/services/token-vault.service";
import { config } from "@/utils/env";

type StepUpExchangeInput = {
	code: string;
	state: string;
	dpopProof: string;
};

type StepUpIdentity = {
	userId: string;
	orgId: string;
	directoryUserId: string;
	sessionKey: string;
};

export type CliStepUpChallenge = {
	authorize_url: string;
	state: string;
	device_code: string;
	user_code: string;
	interval: number;
	expires_in: number;
	client_id: string;
	token_url: string;
};

type CliStepUpCompleteInput = {
	state: string;
	deviceCode: string;
	accessToken: string;
};

/** Clock skew allowed between this API and Atrium when checking token iat. */
const CLI_STEP_UP_ISSUED_SKEW_SECONDS = 120;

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

function hashDeviceCode(deviceCode: string) {
	return createHash("sha256").update(deviceCode).digest("hex");
}

function sameDeviceCodeHash(stored: string, presented: string) {
	const left = Buffer.from(stored);
	const right = Buffer.from(presented);
	return left.length === right.length && timingSafeEqual(left, right);
}

function assertDeviceCode(code: string) {
	if (!code || code.length > 2048 || /[\s\u0000-\u001f]/.test(code)) {
		throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
	}
}

function assertStepUpAccessToken(token: string) {
	if (!token || token.length > 8192 || token.split(".").length !== 3 || /[\s\u0000-\u001f]/.test(token)) {
		throw new AppError("Step-up could not be completed.", 401, "STEP_UP_EXCHANGE_FAILED");
	}
}

/** Authorize and token URLs handed to the CLI. Rejects non-http(s) and userinfo. */
function requireHttpUrl(value: string): string {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		throw new AppError("Step-up could not be started.", 503, "STEP_UP_EXCHANGE_FAILED");
	}
	if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || !url.hostname) {
		throw new AppError("Step-up could not be started.", 503, "STEP_UP_EXCHANGE_FAILED");
	}
	return url.toString();
}

/** Verification page must stay on the configured issuer. */
function requireIssuerUrl(value: string): string {
	const url = new URL(requireHttpUrl(value));
	const issuer = new URL(publicTokenEndpoint());
	if (url.origin !== issuer.origin) {
		throw new AppError("Step-up could not be started.", 503, "STEP_UP_EXCHANGE_FAILED");
	}
	return url.toString();
}

function finitePositive(value: number | undefined, fallback: number, max: number) {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return fallback;
	return Math.min(Math.floor(value), max);
}

function safeUserCode(value: string) {
	const code = value.trim();
	if (!code || code.length > 64 || /[^A-Za-z0-9-]/.test(code)) return "";
	return code;
}

export class StepUpService {
	/** Store a single-use state and return the Atrium authorize URL that carries it. */
	public static async begin(caller: TokenVaultCaller, returnPath: unknown) {
		const identity = requireStepUpCaller(caller);
		const safeReturn = safeStepUpReturnPath(returnPath);
		const now = new Date();
		await StepUpService.clearStale(identity, now);
		const db = await DB.getInstance();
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
				device_code_hash: null,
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
	 * Start step-up for a CLI broker session.
	 * The envsync-cli client is device-code only and has no redirect URI, so the
	 * browser web callback cannot present the CLI DPoP key. The device code hash
	 * is stored with that key; `completeCli` is the only way to elevate it.
	 */
	public static async beginCli(caller: TokenVaultCaller): Promise<CliStepUpChallenge> {
		if (caller.clientId !== config.ATRIUM_CLI_CLIENT_ID) {
			throw new ForbiddenError("Broker step-up starts from the EnvSync CLI.", "BROKER_CLIENT_REQUIRED");
		}
		const identity = requireStepUpCaller(caller);
		const challenge = await StepUpService.cliDeviceChallenge();
		const now = new Date();
		await StepUpService.clearStale(identity, now);
		const db = await DB.getInstance();
		const state = createStepUpState();
		await db
			.insertInto("step_up_oauth_state")
			.values({
				state,
				user_id: identity.userId,
				org_id: identity.orgId,
				directory_user_id: identity.directoryUserId,
				session_key: identity.sessionKey,
				return_path: STEP_UP_RETURN_PATH,
				device_code_hash: hashDeviceCode(challenge.device_code),
				created_at: now,
				expires_at: new Date(now.getTime() + Math.min(STEP_UP_STATE_TTL_MS, challenge.expires_in * 1000)),
				consumed_at: null,
			})
			.execute();
		return {
			authorize_url: challenge.authorize_url,
			state,
			device_code: challenge.device_code,
			user_code: challenge.user_code,
			interval: challenge.interval,
			expires_in: challenge.expires_in,
			client_id: config.ATRIUM_CLI_CLIENT_ID,
			token_url: challenge.token_url,
		};
	}

	/**
	 * Record elevation for the CLI session that started the device-code challenge.
	 * The access token must be DPoP-bound to that same key and carry `step_up` for
	 * the CLI client. A browser key, another device, or another user cannot redeem it.
	 * A rejected token does not consume the challenge.
	 */
	public static async completeCli(caller: TokenVaultCaller, input: CliStepUpCompleteInput) {
		if (caller.clientId !== config.ATRIUM_CLI_CLIENT_ID) {
			throw new ForbiddenError("The step-up login used a different client.", "STEP_UP_CLIENT_MISMATCH");
		}
		const identity = requireStepUpCaller(caller);
		const state = input.state.trim();
		if (!isStepUpState(state)) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
		}
		const deviceCode = input.deviceCode.trim();
		assertDeviceCode(deviceCode);
		const accessToken = input.accessToken.trim();
		assertStepUpAccessToken(accessToken);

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
			throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
		}
		if (!pending.device_code_hash || !sameDeviceCodeHash(pending.device_code_hash, hashDeviceCode(deviceCode))) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
		}

		let claims: Record<string, unknown>;
		try {
			claims = (await verifyJWTToken(accessToken)) as Record<string, unknown>;
		} catch (error) {
			if (error instanceof AppError) throw error;
			infoLogs("cli step-up token was rejected", LogTypes.ERROR, "StepUpService");
			throw new AppError("Step-up could not be completed.", 401, "STEP_UP_EXCHANGE_FAILED");
		}
		StepUpService.assertCliStepUpToken(claims, identity, pending.created_at);

		const consumed = await StepUpService.consume(state);
		if (!consumed) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
		}
		if (
			consumed.user_id !== identity.userId ||
			consumed.org_id !== identity.orgId ||
			consumed.directory_user_id !== identity.directoryUserId ||
			consumed.session_key !== identity.sessionKey ||
			consumed.device_code_hash !== pending.device_code_hash
		) {
			throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
		}

		const elevatedUntil = await StepUpService.recordElevation(identity);
		return { elevated_until: elevatedUntil.toISOString() };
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
			throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
		}
		// A CLI device-code challenge is completed only by completeCli. Burning it
		// here would let a browser authorization code elevate the CLI device key.
		if (pending.device_code_hash) {
			throw new AppError("The step-up state is not valid.", 400, "STEP_UP_STATE_INVALID");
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

	private static async clearStale(identity: StepUpIdentity, now: Date) {
		const db = await DB.getInstance();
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
	}

	private static async cliDeviceChallenge() {
		let started: Awaited<ReturnType<typeof startCliStepUpDeviceAuthorization>>;
		try {
			started = await startCliStepUpDeviceAuthorization();
		} catch (error) {
			if (error instanceof AppError) throw error;
			infoLogs("cli step-up device authorization failed", LogTypes.ERROR, "StepUpService");
			throw new AppError("Step-up could not be started.", 503, "STEP_UP_EXCHANGE_FAILED");
		}
		const deviceCode = started.device_code.trim();
		if (!deviceCode || deviceCode.length > 2048 || /[\s\u0000-\u001f]/.test(deviceCode)) {
			throw new AppError("Step-up could not be started.", 503, "STEP_UP_EXCHANGE_FAILED");
		}
		const authorizeUrl = requireIssuerUrl(started.verification_uri_complete || started.verification_uri);
		if (authorizeUrl.includes(deviceCode)) {
			throw new AppError("Step-up could not be started.", 503, "STEP_UP_EXCHANGE_FAILED");
		}
		return {
			authorize_url: authorizeUrl,
			device_code: deviceCode,
			user_code: safeUserCode(started.user_code),
			interval: finitePositive(started.interval, 5, 120),
			expires_in: finitePositive(started.expires_in, 600, 3600),
			// The CLI redeems on the public token endpoint, not whatever host
			// discovery advertised. A mismatched host is not a place to send the code.
			token_url: requireHttpUrl(publicTokenEndpoint()),
		};
	}

	/** Possession of the initiating CLI key, plus subject, client, scope, and freshness. */
	private static assertCliStepUpToken(
		claims: Record<string, unknown>,
		identity: StepUpIdentity,
		challengeCreatedAt: Date,
	) {
		const sub = typeof claims.sub === "string" ? claims.sub : "";
		if (!sub || sub !== identity.directoryUserId) {
			throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
		}
		if (confirmationThumbprint(claims) !== identity.sessionKey) {
			throw new ForbiddenError("Step-up login was for a different user.", "STEP_UP_USER_MISMATCH");
		}
		const tokenClient = typeof claims.client_id === "string" ? claims.client_id : "";
		if (tokenClient !== config.ATRIUM_CLI_CLIENT_ID) {
			throw new ForbiddenError("The step-up login used a different client.", "STEP_UP_CLIENT_MISMATCH");
		}
		if (!scopeIncludesStepUp(claims.scope)) {
			throw new ForbiddenError("The step-up login did not include the step_up scope.", "STEP_UP_SCOPE_MISSING");
		}
		const issuedAt = typeof claims.iat === "number" ? claims.iat : 0;
		const earliest = Math.floor(challengeCreatedAt.getTime() / 1000) - CLI_STEP_UP_ISSUED_SKEW_SECONDS;
		if (!issuedAt || issuedAt < earliest) {
			throw new AppError("The step-up login is not for this challenge.", 401, "STEP_UP_EXCHANGE_FAILED");
		}
	}

	private static async recordElevation(identity: StepUpIdentity) {
		const elevatedUntil = new Date(Date.now() + STEP_UP_ELEVATION_MS);
		const db = await DB.getInstance();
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
		return elevatedUntil;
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
