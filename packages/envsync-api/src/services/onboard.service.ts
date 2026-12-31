import type { Context } from "hono";

import {
	decryptBootstrapSecret,
	encryptBootstrapSecret,
	generateBootstrapPassword,
	generateBrowserNonce,
	generateOnboardId,
	generatePollSecret,
	hashClientIp,
	hashOnboardSecret,
	secretsMatch,
} from "@/helpers/onboard-crypto";
import { consumeRateLimit } from "@/helpers/onboard-rate-limit";
import {
	approveDeviceGrant,
	directoryUserHasPassword,
	passwordGrantLogin,
	publicTokenEndpoint,
	setDirectoryUserPassword,
	startCliDeviceAuthorization,
} from "@/helpers/identity";
import { deviceLabel, verifyDpopProof } from "@/helpers/dpop";
import { bindBrowserSession } from "@/helpers/web-session";
import {
	ONBOARD_NONCE_HEADER,
	ONBOARD_POLL_HEADER,
	clearOnboardCookie,
	readOnboardCookie,
	setOnboardCookie,
} from "@/helpers/web-auth";
import { AppError } from "@/libs/errors";
import { DB } from "@/libs/db";
import infoLogs, { LogTypes } from "@/libs/logger";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { InviteService } from "@/services/invite.service";
import { OrgProvisioningService } from "@/services/org-provisioning.service";
import { SignupOtpService, OTP_SEND_MESSAGE } from "@/services/signup-otp.service";
import type { OnboardSession, OnboardSessionStatus } from "@/types/db";
import { config } from "@/utils/env";

export const ONBOARD_SESSION_TTL_MS = 15 * 60 * 1000;
export const ONBOARD_POLL_INTERVAL_SEC = 2;
export const BOOTSTRAP_TTL_MS = 10 * 60 * 1000;
const SESSION_CREATES_PER_HOUR = 20;

const TERMINAL: ReadonlySet<OnboardSessionStatus> = new Set([
	"completed",
	"expired",
	"denied",
	"failed",
]);

export const PUBLIC_ONBOARD_STATUSES = [
	"pending_email",
	"pending_org",
	"pending_web_session",
	"pending_cli",
	"completed",
	"expired",
	"denied",
] as const;

export type PublicOnboardStatus = (typeof PUBLIC_ONBOARD_STATUSES)[number];

export function publicOnboardStatus(status: OnboardSessionStatus): PublicOnboardStatus {
	switch (status) {
		case "pending_org":
			return "pending_org";
		case "pending_web_session":
			return "pending_web_session";
		case "pending_cli":
			return "pending_cli";
		case "completed":
			return "completed";
		case "expired":
			return "expired";
		case "denied":
		case "failed":
			return "denied";
		default:
			return "pending_email";
	}
}

type OnboardRow = OnboardSession;

function landingOrigin() {
	return (config.LANDING_PAGE_URL || "").replace(/\/$/, "");
}

function apiOrigin() {
	return (config.API_URL || "").replace(/\/$/, "");
}

function dashboardOrigin() {
	return (config.DASHBOARD_URL || "").replace(/\/$/, "");
}

function publicMcpUrl() {
	return (config.MCP_PUBLIC_BASE_URL?.trim() || "https://mcp.envsync.cloud").replace(/\/$/, "");
}

function clientIp(c: Context) {
	const forwarded = c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for") || "";
	return forwarded.split(",")[0]?.trim() || "unknown";
}

function pollSecretFrom(c: Context) {
	const pollHeader = c.req.header(ONBOARD_POLL_HEADER)?.trim();
	if (pollHeader) return pollHeader;
	const header = c.req.header("Authorization") ?? "";
	return header.replace(/^Bearer\s+/i, "").trim();
}

function browserNonceFrom(c: Context) {
	return c.req.header(ONBOARD_NONCE_HEADER)?.trim() || readOnboardCookie(c) || "";
}

function expiresIn(row: OnboardRow) {
	return Math.max(0, Math.floor((row.expires_at.getTime() - Date.now()) / 1000));
}

function mcpPayload(status: OnboardSessionStatus) {
	return {
		url: publicMcpUrl(),
		transport: "streamable-http" as const,
		auth: status === "completed" ? ("oauth_browser" as const) : ("pending_oauth" as const),
	};
}

function pollShape(row: OnboardRow, interval = ONBOARD_POLL_INTERVAL_SEC) {
	return {
		status: row.status,
		user_code: row.user_code,
		expires_in: expiresIn(row),
		interval,
		org_id: row.org_id,
		org_name: row.org_name,
		email: row.email,
		mcp: mcpPayload(row.status),
	};
}

function statusShape(row: OnboardRow) {
	return {
		status: publicOnboardStatus(row.status),
		user_code: row.user_code,
		expires_in: expiresIn(row),
		org_id: row.org_id,
		org_name: row.org_name,
		email: row.email,
	};
}

async function loadSession(id: string) {
	const db = await DB.getInstance();
	return db.selectFrom("onboard_sessions").selectAll().where("id", "=", id).executeTakeFirst();
}

async function touch(id: string, patch: Partial<OnboardRow>) {
	const db = await DB.getInstance();
	return db
		.updateTable("onboard_sessions")
		.set({ ...patch, updated_at: new Date() })
		.where("id", "=", id)
		.returningAll()
		.executeTakeFirstOrThrow();
}

async function touchLive(id: string, patch: Partial<OnboardRow>) {
	const db = await DB.getInstance();
	return db
		.updateTable("onboard_sessions")
		.set({ ...patch, updated_at: new Date() })
		.where("id", "=", id)
		.where("status", "not in", ["completed", "expired", "denied", "failed"])
		.returningAll()
		.executeTakeFirst();
}

async function expireIfNeeded(row: OnboardRow) {
	if (TERMINAL.has(row.status)) return row;
	if (row.expires_at.getTime() > Date.now()) return row;
	return touch(row.id, { status: "expired" });
}

function assertLive(row: OnboardRow) {
	if (row.status === "expired") {
		throw new AppError("This onboarding session expired.", 410, "ONBOARD_EXPIRED");
	}
	if (row.status === "denied") {
		throw new AppError("This onboarding session was cancelled.", 409, "ONBOARD_DENIED");
	}
	if (row.status === "failed") {
		throw new AppError("Onboarding failed. Start again.", 409, "ONBOARD_FAILED");
	}
}

function assertPollAuth(row: OnboardRow, secret: string) {
	if (!secret || !secretsMatch(secret, row.poll_secret_hash)) {
		throw new AppError("Onboarding poll secret is invalid.", 401, "ONBOARD_POLL_UNAUTHORIZED");
	}
}

function assertBrowserAuth(row: OnboardRow, nonce: string) {
	if (!row.browser_nonce_hash || !nonce || !secretsMatch(nonce, row.browser_nonce_hash)) {
		throw new AppError("Open the onboarding page from the link in your terminal.", 401, "ONBOARD_BROWSER_REQUIRED");
	}
}

function assertStatus(row: OnboardRow, allowed: OnboardSessionStatus[]) {
	if (!allowed.includes(row.status)) {
		throw new AppError("This onboarding step is not available.", 409, "ONBOARD_INVALID_STATE");
	}
}

export class OnboardService {
	public static assertHosted() {
		EditionPolicyService.assertPublicOrgSignupEnabled();
	}

	public static async createSession(
		c: Context,
		input: { email?: string; device_label?: string },
	) {
		this.assertHosted();
		const ip = clientIp(c);
		const allowed = await consumeRateLimit(
			`onboard:ip:${hashClientIp(ip)}`,
			SESSION_CREATES_PER_HOUR,
			3600,
		);
		if (!allowed) {
			throw new AppError("Too many onboarding attempts. Try again later.", 429, "ONBOARD_RATE_LIMITED");
		}

		let device;
		try {
			device = await startCliDeviceAuthorization();
		} catch (error) {
			infoLogs(
				`Onboard device authorization failed: ${error instanceof Error ? error.message : "unknown"}`,
				LogTypes.ERROR,
				"OnboardService",
			);
			throw new AppError("Could not start CLI login. Try again.", 503, "ONBOARD_FAILED");
		}

		const sessionId = generateOnboardId("ob_");
		const pollSecret = generatePollSecret();
		const now = new Date();
		const emailHint = input.email?.trim() || "";
		const db = await DB.getInstance();
		await db
			.insertInto("onboard_sessions")
			.values({
				id: sessionId,
				poll_secret_hash: hashOnboardSecret(pollSecret),
				browser_nonce_hash: null,
				email: null,
				email_normalized: null,
				status: "pending_browser",
				user_code: device.user_code,
				cli_device_code_hash: hashOnboardSecret(device.device_code),
				cli_client_id: device.client_id,
				cli_token_url: device.token_endpoint,
				org_id: null,
				user_id: null,
				atrium_user_id: null,
				org_name: null,
				bootstrap_secret_blob: null,
				bootstrap_secret_expires_at: null,
				ip_hash: hashClientIp(ip),
				user_agent: (c.req.header("user-agent") || input.device_label || "").slice(0, 240),
				expires_at: new Date(now.getTime() + ONBOARD_SESSION_TTL_MS),
				completed_at: null,
				last_poll_at: null,
				created_at: now,
				updated_at: now,
			})
			.execute();

		const browserUrl = new URL(`${landingOrigin()}/auth`);
		browserUrl.searchParams.set("sid", sessionId);
		if (emailHint) browserUrl.searchParams.set("email", emailHint);

		return {
			session_id: sessionId,
			poll_secret: pollSecret,
			user_code: device.user_code,
			browser_url: browserUrl.toString(),
			poll_url: `${apiOrigin()}/api/onboard/sessions/${sessionId}`,
			status_url: `${apiOrigin()}/api/onboard/sessions/${sessionId}/status`,
			expires_in: Math.floor(ONBOARD_SESSION_TTL_MS / 1000),
			interval: ONBOARD_POLL_INTERVAL_SEC,
			cli_login: {
				device_code: device.device_code,
				user_code: device.user_code,
				verification_uri_complete: device.verification_uri_complete,
				expires_in: device.expires_in,
				interval: device.interval,
				client_id: device.client_id,
				token_url: device.token_endpoint,
			},
		};
	}

	public static async poll(c: Context, sessionId: string) {
		this.assertHosted();
		let row = await expireIfNeeded(await this.requireSession(sessionId));
		assertPollAuth(row, pollSecretFrom(c));

		let interval = ONBOARD_POLL_INTERVAL_SEC;
		if (row.last_poll_at && Date.now() - row.last_poll_at.getTime() < interval * 1000) {
			interval = interval * 2;
		}
		await touch(row.id, { last_poll_at: new Date() });

		if (row.status === "expired") {
			throw new AppError("This onboarding session expired.", 410, "ONBOARD_EXPIRED");
		}
		if (row.status === "denied") {
			throw new AppError("This onboarding session was cancelled.", 409, "ONBOARD_DENIED");
		}
		if (row.status === "failed") {
			throw new AppError("Onboarding failed. Start again.", 409, "ONBOARD_FAILED");
		}

		if (
			(row.status === "pending_web_session" || row.status === "pending_cli") &&
			row.atrium_user_id
		) {
			await this.promoteToPendingCli(row);
			const latest = await loadSession(row.id);
			if (latest) row = latest;
		}

		return pollShape(row, interval);
	}

	public static async status(c: Context, sessionId: string) {
		this.assertHosted();
		let row = await expireIfNeeded(await this.requireSession(sessionId));
		assertPollAuth(row, pollSecretFrom(c));

		if (
			(row.status === "pending_web_session" || row.status === "pending_cli") &&
			row.atrium_user_id
		) {
			await this.promoteToPendingCli(row);
			const latest = await loadSession(row.id);
			if (latest) row = latest;
		}

		return statusShape(row);
	}

	public static async bindBrowser(c: Context, sessionId: string) {
		this.assertHosted();
		let row = await expireIfNeeded(await this.requireSession(sessionId));
		assertLive(row);

		const remaining = expiresIn(row);
		if (row.status === "pending_browser") {
			const nonce = generateBrowserNonce();
			row = await touch(row.id, {
				browser_nonce_hash: hashOnboardSecret(nonce),
				status: "pending_email",
			});
			setOnboardCookie(c, nonce, remaining);
			return { status: row.status, browser_nonce: nonce, user_code: row.user_code };
		}

		const existing = browserNonceFrom(c);
		assertBrowserAuth(row, existing);
		setOnboardCookie(c, existing, remaining);
		return { status: row.status, browser_nonce: existing, user_code: row.user_code };
	}

	public static async submitEmail(c: Context, sessionId: string, email: string) {
		this.assertHosted();
		const row = await expireIfNeeded(await this.requireSession(sessionId));
		assertLive(row);
		assertBrowserAuth(row, browserNonceFrom(c));
		assertStatus(row, ["pending_email", "pending_otp"]);

		const normalized = InviteService.normalizeEmail(email);
		await touch(row.id, {
			email,
			email_normalized: normalized,
			status: "pending_otp",
		});

		await SignupOtpService.send({
			sessionId: row.id,
			emailNormalized: normalized,
			ipHash: row.ip_hash || hashClientIp(clientIp(c)),
		});

		return { message: OTP_SEND_MESSAGE };
	}

	public static async verifyOtp(c: Context, sessionId: string, code: string) {
		this.assertHosted();
		const row = await expireIfNeeded(await this.requireSession(sessionId));
		assertLive(row);
		assertBrowserAuth(row, browserNonceFrom(c));
		assertStatus(row, ["pending_otp"]);
		if (!row.email_normalized) {
			throw new AppError("Enter your email first.", 400, "ONBOARD_EMAIL_REQUIRED");
		}

		const result = await SignupOtpService.verify({
			sessionId: row.id,
			emailNormalized: row.email_normalized,
			code,
		});
		if (result === "locked") {
			throw new AppError("Too many incorrect codes. Request a new one.", 400, "OTP_LOCKED");
		}
		if (result !== "ok") {
			throw new AppError("That code is incorrect or expired.", 400, "OTP_INVALID");
		}

		const existing = await InviteService.findUsersByEmail(row.email_normalized);
		const user = existing[0];
		if (user) {
			// Existing directory user — do NOT overwrite their password. The historical
			// behaviour here set a random bootstrap secret to make `passwordGrantLogin`
			// succeed, which silently replaced the real password a user had chosen in
			// a different flow. That broke every subsequent sign-in they attempted.
			// Only mint a bootstrap secret for users whose identity record has no
			// password set (migration users, or future headless-social subjects).
			const hasPassword = await directoryUserHasPassword(user.auth_service_id).catch(
				() => true, // Fail safe: treat lookup failure as "has password", refuse to overwrite.
			);
			if (hasPassword) {
				const db = await DB.getInstance();
				const org = await db
					.selectFrom("orgs")
					.select("name")
					.where("id", "=", user.org_id)
					.executeTakeFirst();
				await touch(row.id, {
					status: "failed",
					user_id: user.id,
					org_id: user.org_id,
					atrium_user_id: user.auth_service_id,
					org_name: org?.name ?? null,
				});
				throw new AppError(
					"This email is already registered. Sign in with your existing password.",
					409,
					"ONBOARD_EXISTING_PASSWORD",
				);
			}

			await this.storeBootstrapPassword(row.id, user.auth_service_id);
			const db = await DB.getInstance();
			const org = await db
				.selectFrom("orgs")
				.select("name")
				.where("id", "=", user.org_id)
				.executeTakeFirst();
			const updated = await touch(row.id, {
				status: "pending_web_session",
				user_id: user.id,
				org_id: user.org_id,
				atrium_user_id: user.auth_service_id,
				org_name: org?.name ?? null,
			});
			await this.promoteToPendingCli(updated);
			const latest = (await loadSession(row.id)) ?? updated;
			return {
				status: latest.status,
				account: "existing" as const,
				user_code: latest.user_code,
				complete_url: `${dashboardOrigin()}/onboard/complete?sid=${encodeURIComponent(row.id)}`,
			};
		}

		const updated = await touch(row.id, { status: "pending_org" });
		return {
			status: updated.status,
			account: "new" as const,
			user_code: updated.user_code,
			complete_url: null,
		};
	}

	public static async createOrg(
		c: Context,
		sessionId: string,
		input: { name: string; full_name: string; size?: string; website?: string },
	) {
		this.assertHosted();
		const row = await expireIfNeeded(await this.requireSession(sessionId));
		assertLive(row);
		assertBrowserAuth(row, browserNonceFrom(c));
		assertStatus(row, ["pending_org"]);
		if (!row.email_normalized || !row.email) {
			throw new AppError("Enter your email first.", 400, "ONBOARD_EMAIL_REQUIRED");
		}

		const password = generateBootstrapPassword();
		try {
			const provisioned = await OrgProvisioningService.provisionOrganization({
				org: {
					name: input.name.trim(),
					size: input.size?.trim() || undefined,
					website: input.website?.trim() || null,
				},
				adminUser: {
					email: row.email_normalized,
					full_name: input.full_name.trim(),
					password,
				},
				source: "hosted_signup",
			});

			const db = await DB.getInstance();
			const user = await db
				.selectFrom("users")
				.select(["id", "auth_service_id"])
				.where("id", "=", provisioned.user_id)
				.executeTakeFirstOrThrow();

			const updated = await touch(row.id, {
				status: "pending_web_session",
				org_id: provisioned.org_id,
				user_id: provisioned.user_id,
				atrium_user_id: user.auth_service_id,
				org_name: input.name.trim(),
				bootstrap_secret_blob: encryptBootstrapSecret(password),
				bootstrap_secret_expires_at: new Date(Date.now() + BOOTSTRAP_TTL_MS),
			});
			await this.promoteToPendingCli(updated);
			const latest = (await loadSession(row.id)) ?? updated;

			return {
				status: latest.status,
				org_name: input.name.trim(),
				complete_url: `${dashboardOrigin()}/onboard/complete?sid=${encodeURIComponent(row.id)}`,
				generated_certificate_bundle: provisioned.generated_certificate_bundle ?? null,
			};
		} catch (error) {
			if (error instanceof AppError) {
				if (error.code !== "ATRIUM_DEVICE_APPROVE_FAILED") {
					await touch(row.id, { status: "failed" }).catch(() => undefined);
				}
				throw error;
			}
			infoLogs(
				`Onboard org provision failed: ${error instanceof Error ? error.message : "unknown"}`,
				LogTypes.ERROR,
				"OnboardService",
			);
			await touch(row.id, { status: "failed" });
			throw new AppError("Could not create the organization. Try again.", 500, "ONBOARD_FAILED");
		}
	}

	public static async createWebSession(
		c: Context,
		sessionId: string,
		input: { device_label?: unknown },
	) {
		this.assertHosted();
		const row = await expireIfNeeded(await this.requireSession(sessionId));
		assertLive(row);
		assertBrowserAuth(row, browserNonceFrom(c));
		const webSessionAllowed =
			row.status === "pending_web_session" ||
			row.status === "pending_cli" ||
			row.status === "completed";
		if (!webSessionAllowed) {
			throw new AppError("This onboarding step is not available.", 409, "ONBOARD_INVALID_STATE");
		}
		if (!row.email_normalized || !row.atrium_user_id) {
			throw new AppError("Verify your email first.", 400, "ONBOARD_EMAIL_REQUIRED");
		}
		if (
			!row.bootstrap_secret_blob ||
			!row.bootstrap_secret_expires_at ||
			row.bootstrap_secret_expires_at.getTime() <= Date.now()
		) {
			throw new AppError("Sign-in expired. Start again.", 410, "ONBOARD_EXPIRED");
		}

		const proof = c.req.header("DPoP") ?? "";
		const proofJkt = await verifyDpopProof({
			proof,
			method: "POST",
			url: publicTokenEndpoint(),
			accessToken: "",
		});

		const password = decryptBootstrapSecret(row.bootstrap_secret_blob);
		let tokenData;
		try {
			tokenData = await passwordGrantLogin(
				row.email_normalized,
				password,
				config.ATRIUM_WEB_CLIENT_ID,
				config.ATRIUM_WEB_CLIENT_SECRET,
				proof,
			);
		} catch (error) {
			const details = atriumErrorDetails(error);
			infoLogs(
				`Onboard web-session mint failed: status=${details.status} message=${details.message}`,
				LogTypes.ERROR,
				"OnboardService",
			);
			const latest = await loadSession(row.id);
			if (latest?.status === "denied") {
				throw new AppError("This onboarding session was cancelled.", 409, "ONBOARD_DENIED");
			}
			if (latest?.status === "expired") {
				throw new AppError("This onboarding session expired.", 410, "ONBOARD_EXPIRED");
			}
			const handedOff = await this.promoteToPendingCli(row);
			const after = await loadSession(row.id);
			if (after?.status === "denied") {
				throw new AppError("This onboarding session was cancelled.", 409, "ONBOARD_DENIED");
			}
			if (after?.status === "expired") {
				throw new AppError("This onboarding session expired.", 410, "ONBOARD_EXPIRED");
			}
			if (handedOff) {
				clearOnboardCookie(c);
				throw new AppError(
					"Your CLI is ready. Sign in to the dashboard separately.",
					401,
					"DPOP_EXCHANGE_FAILED",
				);
			}
			throw new AppError(
				"Sign-in could not be completed. Try again.",
				401,
				"DPOP_EXCHANGE_FAILED",
			);
		}

		const session = await bindBrowserSession(
			c,
			tokenData,
			proofJkt,
			deviceLabel(input.device_label, "Browser"),
		);

		await this.promoteToPendingCli(row);
		const db = await DB.getInstance();
		await db
			.updateTable("onboard_sessions")
			.set({
				bootstrap_secret_blob: null,
				bootstrap_secret_expires_at: null,
				updated_at: new Date(),
			})
			.where("id", "=", row.id)
			.where("status", "not in", ["denied", "expired"])
			.execute();
		const latest = await loadSession(row.id);

		clearOnboardCookie(c);
		const status =
			latest?.status === "completed"
				? ("completed" as const)
				: latest?.status === "pending_cli"
					? ("pending_cli" as const)
					: ("pending_web_session" as const);
		return {
			...session,
			status,
		};
	}

	/**
	 * One-time dashboard handoff after an invite accept set this user's password.
	 * The bootstrap secret is that same password, not a replacement: createWebSession
	 * still password-grants it, so the check is not skipped and the session is this
	 * directory user. There is no CLI device code — an invented user_code would make
	 * device approval fail the browser handoff.
	 */
	public static async createInviteHandoff(input: {
		email: string;
		userId: string;
		orgId: string;
		password: string;
	}): Promise<{ complete_url: string; browser_nonce: string }> {
		const email = InviteService.normalizeEmail(input.email);
		if (!input.password) {
			throw new AppError("Password is required.", 400, "INVITE_HANDOFF_PASSWORD_REQUIRED");
		}

		const db = await DB.getInstance();
		const user = await db
			.selectFrom("users")
			.select(["id", "email", "org_id", "auth_service_id"])
			.where("id", "=", input.userId)
			.executeTakeFirst();
		if (
			!user?.auth_service_id ||
			!user.email ||
			user.org_id !== input.orgId ||
			InviteService.normalizeEmail(user.email) !== email
		) {
			throw new AppError(
				"Invite handoff does not match this user.",
				409,
				"INVITE_HANDOFF_USER_MISMATCH",
			);
		}

		const org = await db
			.selectFrom("orgs")
			.select("name")
			.where("id", "=", user.org_id)
			.executeTakeFirst();

		const sessionId = generateOnboardId("ob_");
		const nonce = generateBrowserNonce();
		const now = new Date();
		// createWebSession password-grants email_normalized. That has to be the
		// directory username just created for this membership (users.email).
		await db
			.insertInto("onboard_sessions")
			.values({
				id: sessionId,
				poll_secret_hash: hashOnboardSecret(generatePollSecret()),
				browser_nonce_hash: hashOnboardSecret(nonce),
				email: user.email,
				email_normalized: user.email,
				status: "pending_web_session",
				user_code: "",
				cli_device_code_hash: null,
				cli_client_id: null,
				cli_token_url: null,
				org_id: user.org_id,
				user_id: user.id,
				atrium_user_id: user.auth_service_id,
				org_name: org?.name ?? null,
				bootstrap_secret_blob: encryptBootstrapSecret(input.password),
				bootstrap_secret_expires_at: new Date(now.getTime() + BOOTSTRAP_TTL_MS),
				ip_hash: null,
				user_agent: "invite-accept",
				expires_at: new Date(now.getTime() + ONBOARD_SESSION_TTL_MS),
				completed_at: null,
				last_poll_at: null,
				created_at: now,
				updated_at: now,
			})
			.execute();

		return {
			complete_url: `${dashboardOrigin()}/onboard/complete?sid=${encodeURIComponent(sessionId)}`,
			browser_nonce: nonce,
		};
	}

	public static async markCliReady(c: Context, sessionId: string) {
		this.assertHosted();
		const row = await expireIfNeeded(await this.requireSession(sessionId));
		assertPollAuth(row, pollSecretFrom(c));
		assertLive(row);
		assertStatus(row, ["pending_cli", "completed"]);
		if (row.status === "completed") {
			return { status: "completed" as const };
		}
		await touch(row.id, { status: "completed", completed_at: new Date() });
		return { status: "completed" as const };
	}

	public static async deny(c: Context, sessionId: string) {
		this.assertHosted();
		const row = await expireIfNeeded(await this.requireSession(sessionId));
		const poll = pollSecretFrom(c);
		const nonce = browserNonceFrom(c);
		const pollOk = Boolean(poll) && secretsMatch(poll, row.poll_secret_hash);
		const browserOk = Boolean(row.browser_nonce_hash) && Boolean(nonce) && secretsMatch(nonce, row.browser_nonce_hash);
		if (!pollOk && !browserOk) {
			throw new AppError("Not allowed to cancel this session.", 401, "ONBOARD_UNAUTHORIZED");
		}
		if (TERMINAL.has(row.status) && row.status !== "denied") {
			assertLive(row);
		}
		await touch(row.id, { status: "denied" });
		return { status: "denied" as const };
	}

	public static async expireStale() {
		const db = await DB.getInstance();
		await db
			.updateTable("onboard_sessions")
			.set({ status: "expired", updated_at: new Date() })
			.where("expires_at", "<", new Date())
			.where("status", "not in", ["completed", "denied", "expired", "failed"])
			.execute();
	}

	private static async requireSession(id: string) {
		const row = await loadSession(id);
		if (!row) {
			throw new AppError("Onboarding session not found.", 404, "ONBOARD_NOT_FOUND");
		}
		return row;
	}

	private static async storeBootstrapPassword(sessionId: string, atriumUserId: string) {
		const password = generateBootstrapPassword();
		await setDirectoryUserPassword(atriumUserId, password);
		await touch(sessionId, {
			bootstrap_secret_blob: encryptBootstrapSecret(password),
			bootstrap_secret_expires_at: new Date(Date.now() + BOOTSTRAP_TTL_MS),
		});
	}

	private static async promoteToPendingCli(row: OnboardRow): Promise<boolean> {
		let current = await loadSession(row.id);
		if (!current || TERMINAL.has(current.status)) return false;
		if (current.status !== "pending_web_session" && current.status !== "pending_cli") {
			return false;
		}

		const approved = await this.finishCliApproval(current);
		if (!approved) return false;

		current = (await loadSession(row.id)) ?? current;
		if (!current || TERMINAL.has(current.status)) return false;
		if (current.status === "pending_cli") return true;

		const updated = await touchLive(row.id, { status: "pending_cli" });
		return updated?.status === "pending_cli";
	}

	private static async finishCliApproval(row: OnboardRow): Promise<boolean> {
		const current = await loadSession(row.id);
		if (!current || TERMINAL.has(current.status) || !current.atrium_user_id) return false;
		return await approveDeviceGrant(current.user_code, current.atrium_user_id);
	}
}

function atriumErrorDetails(error: unknown): { status: string; body: string; message: string } {
	const message = error instanceof Error ? error.message : String(error);
	if (error && typeof error === "object" && "status" in error && "body" in error) {
		const status = (error as { status: unknown }).status;
		const body = (error as { body: unknown }).body;
		if ((typeof status === "number" || typeof status === "string") && typeof body === "string") {
			return { status: String(status), body: body.slice(0, 2000), message };
		}
	}
	return { status: "unknown", body: "", message };
}
