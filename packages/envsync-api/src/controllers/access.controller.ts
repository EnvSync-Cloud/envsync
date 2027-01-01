import { type Context } from "hono";
import { decodeJwt } from "jose";
import * as openid from "openid-client";

import { config } from "@/utils/env";
import {
	exchangeAuthorizationCode,
	getIdentityIssuer,
	passwordGrantLogin,
	publicTokenEndpoint,
	refreshDirectoryToken,
	revokeDirectoryToken,
} from "@/helpers/identity";
import { atriumSupportsPasswordCode } from "@/helpers/atrium-features";
import {
	AtriumPasswordCodeUnsupported,
	mintPasswordAuthorizationCode,
	PasswordCodeHTTPError,
} from "@/helpers/password-code";
import {
	allowPasswordReset,
	completeAtriumPasswordReset,
	passwordResetCallerIp,
	PasswordResetHTTPError,
	requestAtriumPasswordReset,
} from "@/helpers/password-reset";
import { detectAuthType } from "@/helpers/access";
import {
	confirmationThumbprint,
	defaultDeviceLabel,
	deviceLabel,
	requestProofUrls,
	verifyDpopProof,
} from "@/helpers/dpop";
import {
	clearWebAuthCookies,
	readAccessToken,
	readLoginState,
	readRefreshToken,
	setActiveMembershipCookie,
	setLoginStateCookie,
	setWebAuthCookies,
} from "@/helpers/web-auth";
import {
	bindSocialSelectionToOAuthState,
	consumeStateSelection,
	oauthStateRequiresSelection,
	requireSocialSelectionPin,
	SOCIAL_PIN_INVALID_MESSAGE,
} from "@/helpers/social-selection";
import {
	membershipExchangeError,
	MissingDirectoryMembershipError,
	UserService,
} from "@/services/user.service";
import { EditionPolicyService } from "@/services/edition-policy.service";
import { cliDevicesRequireApproval, OrgService } from "@/services/org.service";
import { SessionDeviceService } from "@/services/session-device.service";
import { verifyJWTToken } from "@/helpers/jwt";
import { bindBrowserSession } from "@/helpers/web-session";
import { AppError } from "@/libs/errors";
import infoLogs, { LogTypes } from "@/libs/logger";

const directoryDiscoveryUrl = () => `${getIdentityIssuer()}/.well-known/openid-configuration`;
const authorizeEndpoint = () => `${getIdentityIssuer()}/oauth/authorize`;

const CODE_CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const RESET_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_TOKEN = /^[A-Za-z0-9_-]{16,512}$/;

/**
 * Same fixed local callbacks as `LOCAL_LANDING_AUTH` in the dashboard arm.
 * Exact strings only. A local install whose landing page is `localhost` still
 * has to accept the `lvh.me` card. A public production callback does not.
 */
const LOCAL_LANDING_AUTH = [
	"http://localhost:8002/auth",
	"http://127.0.0.1:8002/auth",
	"http://lvh.me:8002/auth",
	"http://landing.lvh.me:8002/auth",
];

function isLocalDevHostname(hostname: string): boolean {
	return (
		hostname === "localhost" ||
		hostname === "127.0.0.1" ||
		hostname === "lvh.me" ||
		hostname.endsWith(".localhost") ||
		hostname.endsWith(".lvh.me")
	);
}

function configuredUrlIsLocal(value: string): boolean {
	try {
		return isLocalDevHostname(new URL(value).hostname);
	} catch {
		return false;
	}
}

function localWebInstallation(): boolean {
	return (
		configuredUrlIsLocal(config.LANDING_PAGE_URL) ||
		configuredUrlIsLocal(config.ATRIUM_WEB_CALLBACK_URL)
	);
}

export function allowedWebRedirectUri(value: string): boolean {
	const landing = config.LANDING_PAGE_URL.replace(/\/$/, "");
	if (value === config.ATRIUM_WEB_CALLBACK_URL || value === `${landing}/auth`) return true;
	return localWebInstallation() && LOCAL_LANDING_AUTH.includes(value);
}

function landingAuthUrl() {
	return `${config.LANDING_PAGE_URL.replace(/\/$/, "")}/auth`;
}

const PASSWORD_CODE_FORBIDDEN: Record<string, { error: string; code: string }> = {
	mfa_required: {
		error: "Multi-factor authentication is required. Finish signing in in the browser.",
		code: "MFA_REQUIRED",
	},
	migration_required: {
		error: "Set a password in the browser before signing in this way.",
		code: "MIGRATION_REQUIRED",
	},
	interaction_required: {
		error: "This sign-in needs another step in the browser. Continue there.",
		code: "INTERACTION_REQUIRED",
	},
};

function passwordCodeForbidden(oauthError: string) {
	return PASSWORD_CODE_FORBIDDEN[oauthError] ?? null;
}

/**
 * Forward DPoP-Bind only when this Atrium build advertises password-code
 * (Atrium #115) and the two proofs name each other. Otherwise refresh with
 * the current key. v0.2.0-rc.30 ignores the header; sending a pair it does
 * not understand is avoided so CI against that tag stays on the same-key path.
 */
async function refreshRotation(proof: string, currentJkt: string, bindHeader: string) {
	const bind = bindHeader.trim();
	if (!bind || !(await atriumSupportsPasswordCode())) return { bind: undefined, nextJkt: "" };
	try {
		const nextJkt = await verifyDpopProof({
			proof: bind,
			method: "POST",
			url: publicTokenEndpoint(),
			accessToken: "",
		});
		const currentClaims = decodeJwt(proof) as Record<string, unknown>;
		const nextClaims = decodeJwt(bind) as Record<string, unknown>;
		if (
			nextJkt &&
			nextJkt !== currentJkt &&
			currentClaims.dpop_jkt === nextJkt &&
			nextClaims.prev_jkt === currentJkt
		) {
			return { bind, nextJkt };
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : "unknown";
		infoLogs(message.slice(0, 300), LogTypes.ERROR, "AccessController");
	}
	return { bind: undefined, nextJkt: "" };
}

const clientMetadata: openid.ClientMetadata = {
	client_id: config.ATRIUM_CLI_CLIENT_ID,
	redirect_uris: [],
};
const clientAuth: openid.ClientAuth = openid.None();

export class AccessController {
	private static assertDevSessionAllowed() {
		if (config.NODE_ENV === "production") {
			throw new Error("Local dev session bootstrap is disabled in production");
		}
	}

	private static async setActiveMembershipFromAccessToken(c: Context, accessToken: string) {
		const decoded = await verifyJWTToken(accessToken);
		const authServiceId = typeof decoded.sub === "string" ? decoded.sub : "";
		if (!authServiceId) {
			return undefined;
		}

		const user = await UserService.resolveActiveMembershipByIdpId(authServiceId);
		await UserService.touchLastLogin(user.id);
		setActiveMembershipCookie(c, user.id);
		return user.id;
	}

	private static logTokenFailure(error: unknown) {
		const message = error instanceof Error ? error.message : "unknown";
		infoLogs(
			message.replace(/access_token[^,\s]*/gi, "access_token=[redacted]").slice(0, 300),
			LogTypes.ERROR,
			"AccessController",
		);
	}

	public static readonly createCliLogin = async (c: Context) => {
		const { ATRIUM_CLI_CLIENT_ID } = config;

		const authConfig: openid.Configuration = await openid.discovery(
			new URL(directoryDiscoveryUrl()),
			ATRIUM_CLI_CLIENT_ID,
			clientMetadata,
			clientAuth,
			{
				execute: [openid.allowInsecureRequests],
			},
		);

		const deviceAuthInit = await openid.initiateDeviceAuthorization(authConfig, {
			// token_vault stays unchecked until the user opts in on the consent screen.
			scope: "openid email profile token_vault",
		});

		return c.json(
			{
				message: "CLI login created successfully.",
				verification_uri_complete: deviceAuthInit.verification_uri_complete,
				user_code: deviceAuthInit.user_code,
				device_code: deviceAuthInit.device_code,
				expires_in: deviceAuthInit.expires_in,
				interval: deviceAuthInit.interval,
				client_id: ATRIUM_CLI_CLIENT_ID,
				token_url: authConfig.serverMetadata().token_endpoint,
			},
			201,
		);
	};

	public static readonly registerCliSession = async (c: Context) => {
		const authorization = c.req.header("Authorization") ?? "";
		const accessToken = authorization.replace(/^(?:Bearer|DPoP)\s+/i, "").trim();
		if (!accessToken) {
			return c.json({ error: "No token provided", code: "AUTH_MISSING" }, 401);
		}

		let payload: Record<string, unknown>;
		try {
			payload = (await verifyJWTToken(accessToken)) as Record<string, unknown>;
		} catch (error) {
			if (error instanceof AppError) throw error;
			return c.json({ error: "Session is not valid. Sign in again.", code: "AUTH_INVALID" }, 401);
		}

		const clientId = typeof payload.client_id === "string" ? payload.client_id : "";
		if (clientId !== config.ATRIUM_CLI_CLIENT_ID) {
			return c.json(
				{ error: "Device registration requires a CLI session.", code: "DPOP_INVALID" },
				401,
			);
		}

		const jkt = confirmationThumbprint(payload);
		const directoryUserId = typeof payload.sub === "string" ? payload.sub : "";
		if (!jkt || !directoryUserId) {
			throw new AppError(
				"Session is not bound to a device key. Sign in again.",
				401,
				"DPOP_REQUIRED",
			);
		}

		await verifyDpopProof({
			proof: c.req.header("DPoP") ?? "",
			method: "POST",
			url: c.req.url,
			urls: requestProofUrls(c.req.url),
			accessToken,
			expectedJkt: jkt,
		});

		let userId: string | null = null;
		let metadata: object | null = null;
		try {
			const user = await UserService.resolveActiveMembershipByIdpId(directoryUserId);
			userId = user.id;
			const org = await OrgService.getOrg(user.org_id);
			metadata = org.metadata;
		} catch (error) {
			if (error instanceof AppError) throw error;
			if (!(error instanceof MissingDirectoryMembershipError)) throw error;
		}

		const approvalStatus = cliDevicesRequireApproval(metadata) ? "pending" : "active";
		const status = await SessionDeviceService.touch(
			{
				directoryUserId,
				userId,
				clientId,
				jkt,
				label: defaultDeviceLabel(clientId, c.req.header("user-agent")),
			},
			{ approvalStatus },
		);

		if (status === "pending" && cliDevicesRequireApproval(metadata)) {
			return c.json({ registered: true, pending: true }, 200);
		}
		return c.json({ registered: true }, 200);
	};

	public static readonly createWebLogin = async (c: Context) => {
		const { ATRIUM_WEB_CLIENT_ID, ATRIUM_WEB_CALLBACK_URL } = config;
		// Ordinary sign-in omits the pin and may resolve through `last_login`.
		// A presented pin is this tab's chooser handoff. Redeem it before
		// minting `state`: a missing, expired, or already-consumed row must
		// not start an authorize hop with no selection attached.
		let state = crypto.randomUUID();
		const presentedPin = c.req.query("social_pin");
		if (presentedPin !== undefined) {
			const pinClaims = await requireSocialSelectionPin(presentedPin);
			state = await bindSocialSelectionToOAuthState(state, pinClaims);
		}

		const requestedRedirect = c.req.query("redirect_uri");
		const redirectUri = requestedRedirect || ATRIUM_WEB_CALLBACK_URL;
		if (!allowedWebRedirectUri(redirectUri)) {
			return c.json({ error: "Redirect is not allowed.", code: "REDIRECT_URI_INVALID" }, 400);
		}
		const codeChallenge = c.req.query("code_challenge") ?? "";
		if (codeChallenge && !CODE_CHALLENGE.test(codeChallenge)) {
			return c.json({ error: "PKCE S256 challenge is invalid.", code: "PKCE_INVALID" }, 400);
		}

		setLoginStateCookie(c, state);

		const login = new URL(authorizeEndpoint());
		login.searchParams.set("client_id", ATRIUM_WEB_CLIENT_ID);
		login.searchParams.set("response_type", "code");
		// v0.2.0-rc.30 ignores this on a code success and still returns the code
		// in the query string (plus #_). It does not error. Atrium #115 puts
		// code, state, and iss in the fragment. Landing keeps the query handoff
		// until that build is what ATRIUM_INTERNAL_URL serves.
		login.searchParams.set("response_mode", "fragment");
		login.searchParams.set("scope", "openid email profile");
		login.searchParams.set("redirect_uri", redirectUri);
		login.searchParams.set("state", state);
		if (codeChallenge) {
			login.searchParams.set("code_challenge", codeChallenge);
			login.searchParams.set("code_challenge_method", "S256");
		}

		return c.json({ message: "Web login created successfully.", loginUrl: login.toString() }, 201);
	};

	/**
	 * First-party email + password. The browser sends only a PKCE S256 challenge.
	 * This process asks Atrium, as the confidential web client, for one authorization
	 * code bound to that challenge. Tokens never enter this response.
	 */
	public static readonly passwordWebLogin = async (c: Context) => {
		const body = (await c.req.json().catch(() => null)) as {
			email?: unknown;
			password?: unknown;
			code_challenge?: unknown;
			code_challenge_method?: unknown;
			redirect_uri?: unknown;
		} | null;
		const email = typeof body?.email === "string" ? body.email.trim() : "";
		const password = typeof body?.password === "string" ? body.password : "";
		const codeChallenge = typeof body?.code_challenge === "string" ? body.code_challenge : "";
		const method =
			typeof body?.code_challenge_method === "string" ? body.code_challenge_method : "";
		const redirectUri =
			typeof body?.redirect_uri === "string" && body.redirect_uri
				? body.redirect_uri
				: config.ATRIUM_WEB_CALLBACK_URL;
		if (!email || !password) {
			return c.json({ error: "Email and password are required.", code: "BAD_REQUEST" }, 400);
		}
		if (method !== "S256" || !CODE_CHALLENGE.test(codeChallenge)) {
			return c.json({ error: "PKCE S256 challenge is required.", code: "PKCE_INVALID" }, 400);
		}
		if (!allowedWebRedirectUri(redirectUri)) {
			return c.json({ error: "Redirect is not allowed.", code: "REDIRECT_URI_INVALID" }, 400);
		}
		try {
			const minted = await mintPasswordAuthorizationCode({
				username: email,
				password,
				codeChallenge,
				redirectUri,
			});
			return c.json({ code: minted.code, redirect_uri: redirectUri }, 200);
		} catch (error) {
			if (error instanceof AtriumPasswordCodeUnsupported) {
				return c.json(
					{
						error:
							"Sign-in needs an Atrium confidential password-code endpoint that this version does not provide.",
						code: "ATRIUM_PASSWORD_CODE_UNSUPPORTED",
						endpoint: "POST /oauth/password-code",
					},
					501,
				);
			}
			if (error instanceof PasswordCodeHTTPError && error.status === 403) {
				const forbidden = passwordCodeForbidden(error.oauthError);
				if (forbidden) return c.json(forbidden, 403);
			}
			if (
				error instanceof PasswordCodeHTTPError &&
				(error.status === 400 || error.status === 401)
			) {
				return c.json(
					{ error: "Email or password is incorrect.", code: "INVALID_CREDENTIALS" },
					401,
				);
			}
			if (error instanceof AppError) throw error;
			this.logTokenFailure(error);
			return c.json(
				{ error: "Sign-in didn't finish. Try again.", code: "PASSWORD_CODE_FAILED" },
				502,
			);
		}
	};

	public static readonly createDevWebSession = async (c: Context) => {
		this.assertDevSessionAllowed();

		const email = c.req.query("email");
		const password = c.req.query("password");
		if (!email || !password) {
			return c.json({ error: "email and password are required" }, 400);
		}

		try {
			const clientId = config.ATRIUM_E2E_CLIENT_ID;
			const clientSecret = config.ATRIUM_E2E_CLIENT_SECRET;
			if (!clientId || !clientSecret) {
				return c.json(
					{ error: "Dev session requires the e2e client.", code: "DEV_SESSION_UNAVAILABLE" },
					400,
				);
			}
			const tokenData = await passwordGrantLogin(email, password, clientId, clientSecret);
			setWebAuthCookies(c, tokenData);
			await this.setActiveMembershipFromAccessToken(c, tokenData.access_token);
			return c.json({ message: "Local web session created." }, 200);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return c.json(
				{
					error: "Local dev session bootstrap failed.",
					detail: message,
				},
				500,
			);
		}
	};

	public static readonly exchangeWebLogin = async (c: Context) => {
		const body = (await c.req.json().catch(() => null)) as {
			code?: unknown;
			state?: unknown;
			device_label?: unknown;
			code_verifier?: unknown;
			redirect_uri?: unknown;
		} | null;
		const code = typeof body?.code === "string" ? body.code : "";
		const state = typeof body?.state === "string" ? body.state : "";
		const codeVerifier = typeof body?.code_verifier === "string" ? body.code_verifier : "";
		const redirectUri =
			typeof body?.redirect_uri === "string" && body.redirect_uri
				? body.redirect_uri
				: config.ATRIUM_WEB_CALLBACK_URL;
		if (!code || (!state && !codeVerifier)) {
			return c.json({ error: "Code and state are required.", code: "BAD_REQUEST" }, 400);
		}
		if (codeVerifier && (codeVerifier.length < 43 || codeVerifier.length > 128)) {
			return c.json({ error: "PKCE verifier is invalid.", code: "PKCE_INVALID" }, 400);
		}
		if (!allowedWebRedirectUri(redirectUri)) {
			return c.json({ error: "Redirect is not allowed.", code: "REDIRECT_URI_INVALID" }, 400);
		}

		const expectedState = readLoginState(c);
		if (state) {
			if (!expectedState || state !== expectedState) {
				clearWebAuthCookies(c);
				return c.json({ error: "Invalid login state.", code: "LOGIN_STATE_INVALID" }, 400);
			}
		} else if (expectedState) {
			clearWebAuthCookies(c);
			return c.json({ error: "Invalid login state.", code: "LOGIN_STATE_INVALID" }, 400);
		}

		// Read-and-delete the social selection (if any) bound to this state by
		// createWebLogin. The record is consumed before `bindBrowserSession` so
		// any downstream failure still spends it — a replay can't reuse it.
		// A chooser state with no row was a presented pin. Do not continue
		// into `last_login`. States minted without a pin stay optional.
		const selection = expectedState ? await consumeStateSelection(expectedState) : null;
		if (expectedState && oauthStateRequiresSelection(expectedState) && !selection) {
			clearWebAuthCookies(c);
			return c.json(
				{
					error: SOCIAL_PIN_INVALID_MESSAGE,
					code: "SOCIAL_SELECTION_INVALID",
				},
				401,
			);
		}

		try {
			const proof = c.req.header("DPoP") ?? "";
			const proofJkt = await verifyDpopProof({
				proof,
				method: "POST",
				url: publicTokenEndpoint(),
				accessToken: "",
			});
			const tokenData = await exchangeAuthorizationCode(
				code,
				redirectUri,
				config.ATRIUM_WEB_CLIENT_ID,
				config.ATRIUM_WEB_CLIENT_SECRET,
				proof,
				codeVerifier || undefined,
			);
			const session = await bindBrowserSession(
				c,
				tokenData,
				proofJkt,
				deviceLabel(body?.device_label, "Browser"),
				{ selection: selection ?? undefined },
			);
			return c.json({ message: "Web login completed.", ...session }, 200);
		} catch (error) {
			if (error instanceof AppError) throw error;
			const noOrganization = membershipExchangeError(error);
			if (noOrganization) {
				clearWebAuthCookies(c);
				return c.json(noOrganization, 403);
			}
			this.logTokenFailure(error);
			clearWebAuthCookies(c);
			return c.json(
				{ error: "Sign-in could not be completed. Start again.", code: "DPOP_EXCHANGE_FAILED" },
				401,
			);
		}
	};

	public static readonly refreshWebSession = async (c: Context) => {
		const refreshToken = readRefreshToken(c);
		if (!refreshToken) {
			return c.json(
				{ error: "Session expired. Sign in again.", code: "AUTH_RELOGIN_REQUIRED" },
				401,
			);
		}

		const body = (await c.req.json().catch(() => null)) as { device_label?: unknown } | null;
		try {
			const proof = c.req.header("DPoP") ?? "";
			const proofJkt = await verifyDpopProof({
				proof,
				method: "POST",
				url: publicTokenEndpoint(),
				accessToken: "",
			});
			const rotation = await refreshRotation(proof, proofJkt, c.req.header("DPoP-Bind") ?? "");
			const tokenData = await refreshDirectoryToken(
				refreshToken,
				config.ATRIUM_WEB_CLIENT_ID,
				config.ATRIUM_WEB_CLIENT_SECRET,
				proof,
				rotation.bind,
			);
			const issuedJkt = confirmationThumbprint(
				decodeJwt(tokenData.access_token) as Record<string, unknown>,
			);
			// rc.30 ignores DPoP-Bind and returns a token still bound to the
			// current key. Keep that key. A rotated token's cnf.jkt is the new one.
			let sessionJkt = proofJkt;
			if (issuedJkt === rotation.nextJkt) sessionJkt = rotation.nextJkt;
			else if (issuedJkt && issuedJkt !== proofJkt) {
				return c.json(
					{ error: "Session expired. Sign in again.", code: "AUTH_RELOGIN_REQUIRED" },
					401,
				);
			}
			const session = await bindBrowserSession(
				c,
				tokenData,
				sessionJkt,
				deviceLabel(body?.device_label, "Browser"),
			);
			return c.json(session, 200);
		} catch (error) {
			if (error instanceof AppError) throw error;
			this.logTokenFailure(error);
			clearWebAuthCookies(c);
			return c.json(
				{ error: "Session expired. Sign in again.", code: "AUTH_RELOGIN_REQUIRED" },
				401,
			);
		}
	};

	public static readonly logoutWebLogin = async (c: Context) => {
		const authorization = c.req.header("Authorization") ?? "";
		const headerToken = authorization.replace(/^(?:Bearer|DPoP)\s+/i, "").trim();
		const accessToken = headerToken || readAccessToken(c) || "";
		const refreshToken = readRefreshToken(c) ?? "";
		const proof = c.req.header("DPoP") ?? "";
		if (accessToken && proof) {
			try {
				const proofJkt = await verifyDpopProof({
					proof,
					method: c.req.method,
					url: c.req.url,
					urls: requestProofUrls(c.req.url),
					accessToken,
				});
				const payload = decodeJwt(accessToken);
				const bound = confirmationThumbprint(payload as Record<string, unknown>);
				if (bound && bound === proofJkt && typeof payload.sub === "string") {
					await SessionDeviceService.revokeThumbprint(payload.sub, bound);
				}
			} catch (error) {
				this.logTokenFailure(error);
				if (error instanceof AppError && error.code === "DPOP_REPLAY_UNAVAILABLE") {
					throw error;
				}
			}
		}
		const authType = detectAuthType(accessToken);
		clearWebAuthCookies(c);

		if (authType === "SAML") {
			const dashboard = (config.DASHBOARD_URL || "http://localhost:8080").replace(/\/$/, "");
			// SAML sessions have no identity-provider logout to visit — the SP just drops its
			// cookie and sends the user back to the sign-in surface. Hosted → landing /auth,
			// self-host → dashboard root (SPA bootstrap then triggers operator OIDC). The
			// removed dashboard /login page must not be referenced here.
			const landing = (config.LANDING_PAGE_URL || "").replace(/\/$/, "");
			const logoutUrl = EditionPolicyService.isSelfhosted()
				? `${dashboard}/`
				: `${landing || dashboard}/auth`;
			return c.json(
				{
					message: "Web logout prepared successfully.",
					logoutUrl,
				},
				200,
			);
		}

		await Promise.all([
			refreshToken
				? revokeDirectoryToken(refreshToken, "refresh_token").catch(() => undefined)
				: undefined,
			accessToken
				? revokeDirectoryToken(accessToken, "access_token").catch(() => undefined)
				: undefined,
		]);

		// RFC 7009 revocation already ran. The browser goes back to the EnvSync
		// card. The identity logout page, and any id_token in a query string, stay unused.
		const dashboard = (config.DASHBOARD_URL || "http://localhost:8080").replace(/\/$/, "");
		const landing = (config.LANDING_PAGE_URL || "").replace(/\/$/, "");
		const logoutUrl = EditionPolicyService.isSelfhosted()
			? `${dashboard}/`
			: `${landing || dashboard}/auth`;
		return c.json(
			{
				message: "Web logout prepared successfully.",
				logoutUrl,
			},
			200,
		);
	};

	public static readonly createApiLogin = async (c: Context) => {
		const { ATRIUM_API_CLIENT_ID, ATRIUM_API_REDIRECT_URI } = config;

		const loginUrl = `${authorizeEndpoint()}?client_id=${ATRIUM_API_CLIENT_ID}&response_type=code&scope=openid%20email%20profile&redirect_uri=${encodeURIComponent(ATRIUM_API_REDIRECT_URI)}`;

		return c.json({ message: "API login created successfully.", loginUrl }, 201);
	};

	public static readonly callbackApiLogin = async (c: Context) => {
		const { ATRIUM_API_CLIENT_ID, ATRIUM_API_CLIENT_SECRET, ATRIUM_API_REDIRECT_URI } = config;

		const { code } = c.req.query();

		if (!code) {
			return c.json({ error: "Code is required." }, 400);
		}

		const tokenData = await exchangeAuthorizationCode(
			code,
			ATRIUM_API_REDIRECT_URI,
			ATRIUM_API_CLIENT_ID,
			ATRIUM_API_CLIENT_SECRET,
		);

		return c.json(
			{
				message: "API login callback successful.",
				tokenData,
			},
			200,
		);
	};

	/**
	 * Public forgot-password. The body is the same whether or not the mailbox exists.
	 * Mailer and rate-limit failures stay errors so the page does not claim a message was sent.
	 */
	public static readonly requestPasswordReset = async (c: Context) => {
		const body = (await c.req.json().catch(() => null)) as { email?: unknown } | null;
		const email = typeof body?.email === "string" ? body.email.trim() : "";
		if (!email || email.length > 320 || !RESET_EMAIL.test(email)) {
			return c.json({ error: "Enter a valid email address.", code: "BAD_REQUEST" }, 400);
		}
		const ip = passwordResetCallerIp(c.req.raw.headers);
		const ipKey = ip || "unknown";
		if (!allowPasswordReset(`forgot-ip:${ipKey}`, 20)) {
			return c.json({ error: "Too many requests. Try again later.", code: "SLOW_DOWN" }, 429);
		}
		if (!allowPasswordReset(`forgot-email:${email.toLowerCase()}`, 5)) {
			return c.json({ error: "Too many requests. Try again later.", code: "SLOW_DOWN" }, 429);
		}
		try {
			await requestAtriumPasswordReset(email, ip);
			return c.json({ status: "ok" }, 200);
		} catch (error) {
			return mapPasswordResetFailure(c, error, "request");
		}
	};

	/** Set the password for a reset token minted by Atrium. The token is single-use there. */
	public static readonly completePasswordReset = async (c: Context) => {
		const body = (await c.req.json().catch(() => null)) as {
			token?: unknown;
			password?: unknown;
		} | null;
		const token = typeof body?.token === "string" ? body.token.trim() : "";
		const password = typeof body?.password === "string" ? body.password : "";
		if (!RESET_TOKEN.test(token)) {
			return c.json(
				{ error: "That reset link is invalid or has expired.", code: "INVALID_TOKEN" },
				400,
			);
		}
		if (!password || password.length > 256) {
			return c.json({ error: "Enter a new password.", code: "BAD_REQUEST" }, 400);
		}
		const ip = passwordResetCallerIp(c.req.raw.headers);
		if (!allowPasswordReset(`reset-ip:${ip || "unknown"}`, 10)) {
			return c.json({ error: "Too many requests. Try again later.", code: "SLOW_DOWN" }, 429);
		}
		try {
			await completeAtriumPasswordReset(token, password, ip);
			return c.json({ status: "ok" }, 200);
		} catch (error) {
			return mapPasswordResetFailure(c, error, "complete");
		}
	};
}

function mapPasswordResetFailure(c: Context, error: unknown, kind: "request" | "complete") {
	if (error instanceof PasswordResetHTTPError) {
		if (error.status === 503 || error.code === "mailer_disabled") {
			return c.json(
				{
					error: "We couldn't send a reset email right now. Try again in a moment.",
					code: "MAILER_DISABLED",
				},
				503,
			);
		}
		if (error.status === 429 || error.code === "slow_down") {
			return c.json({ error: "Too many requests. Try again later.", code: "SLOW_DOWN" }, 429);
		}
		if (error.status === 403 || error.code === "password_disabled") {
			return c.json({ error: "Password sign-in isn't used here.", code: "PASSWORD_DISABLED" }, 403);
		}
		if (kind === "complete" && error.code === "invalid_password") {
			const description = error.description.trim();
			return c.json(
				{
					error: description || "That password doesn't meet the requirements.",
					code: "INVALID_PASSWORD",
				},
				400,
			);
		}
		if (kind === "complete") {
			return c.json(
				{ error: "That reset link is invalid or has expired.", code: "INVALID_TOKEN" },
				400,
			);
		}
	}
	if (kind === "request") {
		return c.json(
			{ error: "We couldn't send a reset email. Try again.", code: "PASSWORD_RESET_FAILED" },
			502,
		);
	}
	return c.json(
		{ error: "We couldn't update the password. Try again.", code: "PASSWORD_RESET_FAILED" },
		502,
	);
}
