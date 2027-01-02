import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { getConnInfo } from "hono/bun";
import { decodeJwt } from "jose";

import {
	approveAtriumDevice,
	AtriumDeviceConsentError,
	denyAtriumDevice,
	lookupAtriumDevice,
	type DeviceDecisionInput,
	type DeviceLookupView,
	type DeviceScopeView,
} from "@/helpers/atrium-device-consent";
import { allowedWebRedirectUri } from "@/controllers/access.controller";
import { exchangeAuthorizationCode, type IdentityTokenSet } from "@/helpers/identity";
import { verifyJWTToken } from "@/helpers/jwt";
import { passwordResetCallerIp } from "@/helpers/password-reset";
import { sharedCookieDomain, shouldUseSecureCookies } from "@/helpers/web-auth";
import { expandBrowserOrigins, isAllowedBrowserOrigin } from "@/libs/browser-origins";
import { CacheClient } from "@/libs/cache";
import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";

const APPROVAL_COOKIE = "envsync_device_approval";
const CSRF_COOKIE = "envsync_device_csrf";
const SESSION_PREFIX = "es:device-approval:";
const SESSION_TTL_MS = 10 * 60 * 1000;
const WINDOW_MS = 10 * 60 * 1000;
const BUCKET_LIMIT = 2048;

const LOOKUP_IP_MAX = 30;
const LOOKUP_USER_MAX = 20;
const DECISION_IP_MAX = 15;
const DECISION_USER_MAX = 10;

export interface DevicePublicScope {
	name: string;
	label: string;
	description: string;
	optional: boolean;
}

export interface DevicePublicLookup {
	user_code: string;
	client_name: string;
	scopes: DevicePublicScope[];
	status: "pending";
	expires_at: string;
	account: { email: string };
	csrf_token: string;
}

interface StoredApproval {
	userId: string;
	email: string;
	userCode: string;
	accessToken: string;
	refreshToken: string;
	sessionId: string;
	csrf: string;
	uaHash: string;
	origin: string;
	optionalScopes: string[];
	expiresAt: number;
}

interface LoginProof {
	userId: string;
	email: string;
	accessToken: string;
	refreshToken: string;
	sessionId: string;
}

type DirectoryClient = {
	lookup(userCode: string): Promise<DeviceLookupView>;
	approve(input: DeviceDecisionInput): Promise<unknown>;
	deny(input: DeviceDecisionInput): Promise<unknown>;
};

const realDirectory: DirectoryClient = {
	lookup: lookupAtriumDevice,
	approve: approveAtriumDevice,
	deny: denyAtriumDevice,
};

let directory: DirectoryClient = realDirectory;
let clock = () => Date.now();
let lookupIpMax = LOOKUP_IP_MAX;
let decisionIpMax = DECISION_IP_MAX;
const writtenKeys = new Set<string>();

const buckets = new Map<string, { count: number; resetAt: number }>();
let bucketOps = 0;

export function useDeviceRateLimitsForTests(limits: { lookupIp?: number; decisionIp?: number } | null) {
	lookupIpMax = limits?.lookupIp ?? LOOKUP_IP_MAX;
	decisionIpMax = limits?.decisionIp ?? DECISION_IP_MAX;
	buckets.clear();
	bucketOps = 0;
}

export function resetDeviceApprovalForTests() {
	directory = realDirectory;
	clock = () => Date.now();
	lookupIpMax = LOOKUP_IP_MAX;
	decisionIpMax = DECISION_IP_MAX;
	buckets.clear();
	bucketOps = 0;
	const pending = [...writtenKeys];
	writtenKeys.clear();
	return Promise.all(pending.map(key => CacheClient.del(key).catch(() => undefined)));
}

export function useDeviceDirectoryForTests(next: DirectoryClient | null) {
	directory = next ?? realDirectory;
}

export function useDeviceClockForTests(next: (() => number) | null) {
	clock = next ?? (() => Date.now());
}

/** `XXXX-XXXX` from the terminal, or eight letters typed without the hyphen. */
export function normalizeDeviceUserCode(value: string): string {
	const trimmed = value.trim().toUpperCase();
	const spaced = trimmed.match(/^([A-Z0-9]{4})\s+([A-Z0-9]{4})$/);
	if (spaced) return `${spaced[1]}-${spaced[2]}`;
	const compact = trimmed.match(/^([A-Z0-9]{4})([A-Z0-9]{4})$/);
	if (compact) return `${compact[1]}-${compact[2]}`;
	if (/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(trimmed)) return trimmed;
	return "";
}

function sessionKey(): Buffer {
	return createHash("sha256")
		.update(config.ATRIUM_WEB_CLIENT_SECRET)
		.update("device-approval-v1")
		.digest();
}

function seal(payload: StoredApproval): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", sessionKey(), iv);
	const encrypted = Buffer.concat([
		cipher.update(JSON.stringify(payload), "utf8"),
		cipher.final(),
	]);
	const tag = cipher.getAuthTag();
	return Buffer.concat([iv, tag, encrypted]).toString("base64url");
}

function open(sealed: string): StoredApproval | null {
	try {
		const raw = Buffer.from(sealed, "base64url");
		if (raw.length < 29) return null;
		const decipher = createDecipheriv("aes-256-gcm", sessionKey(), raw.subarray(0, 12));
		decipher.setAuthTag(raw.subarray(12, 28));
		const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
		const parsed = JSON.parse(plain) as StoredApproval;
		if (
			typeof parsed.userId !== "string" ||
			typeof parsed.userCode !== "string" ||
			typeof parsed.csrf !== "string" ||
			typeof parsed.expiresAt !== "number"
		) {
			return null;
		}
		return parsed;
	} catch {
		return null;
	}
}

function cacheKey(cookie: string): string {
	const digest = createHash("sha256").update(cookie).digest("base64url");
	return `${SESSION_PREFIX}${digest}`;
}

async function putSession(cookie: string, payload: StoredApproval) {
	const key = cacheKey(cookie);
	const ttlSeconds = Math.max(1, Math.ceil((payload.expiresAt - clock()) / 1000));
	await CacheClient.set(key, seal(payload), ttlSeconds);
	writtenKeys.add(key);
}

function usedKey(cookie: string): string {
	return `${cacheKey(cookie)}:used`;
}

async function readSession(cookie: string): Promise<StoredApproval | null> {
	const sealed = await CacheClient.get(cacheKey(cookie));
	if (!sealed) return null;
	const payload = open(sealed);
	if (!payload || payload.expiresAt <= clock()) return null;
	return payload;
}

async function sessionWasUsed(cookie: string): Promise<boolean> {
	return (await CacheClient.get(usedKey(cookie))) === "1";
}

async function takeSession(cookie: string): Promise<StoredApproval | null> {
	const key = cacheKey(cookie);
	const sealed = await CacheClient.getdel(key);
	writtenKeys.delete(key);
	if (!sealed) return null;
	const payload = open(sealed);
	if (!payload || payload.expiresAt <= clock()) return null;
	await CacheClient.set(usedKey(cookie), "1", 10 * 60);
	writtenKeys.add(usedKey(cookie));
	return payload;
}

function allow(key: string, max: number): boolean {
	bucketOps += 1;
	const now = clock();
	if (bucketOps % 64 === 0 || buckets.size >= BUCKET_LIMIT) {
		for (const [name, row] of buckets) {
			if (row.resetAt <= now) buckets.delete(name);
		}
	}
	const current = buckets.get(key);
	if (!current || current.resetAt <= now) {
		if (buckets.size >= BUCKET_LIMIT) return false;
		buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
		return true;
	}
	if (current.count >= max) return false;
	current.count += 1;
	return true;
}

function callerIp(c: Context): string {
	let peer = "";
	try {
		peer = getConnInfo(c).remote.address ?? "";
	} catch {
		peer = "";
	}
	return passwordResetCallerIp(c.req.raw.headers, peer) || "unknown";
}

function demandRate(kind: "lookup" | "decision", ip: string, userId = "") {
	const ipMax = kind === "lookup" ? lookupIpMax : decisionIpMax;
	const userMax = kind === "lookup" ? LOOKUP_USER_MAX : DECISION_USER_MAX;
	if (!allow(`${kind}:ip:${ip}`, ipMax)) {
		throw new AppError("Too many attempts. Wait a few minutes and try again.", 429, "DEVICE_RATE_LIMITED");
	}
	if (userId && !allow(`${kind}:user:${userId}`, userMax)) {
		throw new AppError("Too many attempts. Wait a few minutes and try again.", 429, "DEVICE_RATE_LIMITED");
	}
}

export function deviceBrowserOrigins(): string[] {
	return expandBrowserOrigins(
		config.LANDING_PAGE_URL,
		config.DASHBOARD_URL,
		config.ENVSYNC_DEPLOYMENT_MODE === "hosted" || config.ENVSYNC_EDITION === "enterprise"
			? "https://envsync.cloud"
			: undefined,
		config.ENVSYNC_DEPLOYMENT_MODE === "hosted" || config.ENVSYNC_EDITION === "enterprise"
			? "https://app.envsync.cloud"
			: undefined,
	);
}

function demandOrigin(c: Context): string {
	const origin = c.req.header("Origin") ?? "";
	if (!isAllowedBrowserOrigin(origin, deviceBrowserOrigins())) {
		throw new AppError("This page can't approve a device.", 403, "DEVICE_ORIGIN");
	}
	return origin;
}

function tokensMatch(left: string, right: string): boolean {
	const a = Buffer.from(left);
	const b = Buffer.from(right);
	if (a.length === 0 || a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

function uaHash(c: Context): string {
	return createHash("sha256").update(c.req.header("User-Agent") ?? "").digest("base64url");
}

function cookieOptions(httpOnly: boolean, maxAge: number) {
	const domain = sharedCookieDomain();
	return {
		httpOnly,
		secure: shouldUseSecureCookies(),
		sameSite: "Lax" as const,
		path: "/",
		maxAge,
		...(domain ? { domain } : {}),
	};
}

function writeBrowserCookies(c: Context, cookie: string, csrf: string, maxAge: number) {
	setCookie(c, APPROVAL_COOKIE, cookie, cookieOptions(true, maxAge));
	setCookie(c, CSRF_COOKIE, csrf, cookieOptions(false, maxAge));
}

function clearBrowserCookies(c: Context) {
	const domain = sharedCookieDomain();
	for (const name of [APPROVAL_COOKIE, CSRF_COOKIE]) {
		deleteCookie(c, name, { path: "/" });
		if (domain) deleteCookie(c, name, { path: "/", domain });
	}
}

function emailFromToken(token: string | undefined): string {
	if (!token) return "";
	try {
		const email = decodeJwt(token).email;
		return typeof email === "string" && email.includes("@") && email.length <= 320 ? email : "";
	} catch {
		return "";
	}
}

function sidFromToken(token: string | undefined): string {
	if (!token) return "";
	try {
		const sid = decodeJwt(token).sid;
		return typeof sid === "string" && sid.length <= 128 ? sid : "";
	} catch {
		return "";
	}
}

async function loginFromCode(input: {
	code: string;
	codeVerifier: string;
	redirectUri: string;
	dpopProof: string;
}): Promise<LoginProof> {
	if (input.codeVerifier.length < 43 || input.codeVerifier.length > 128) {
		throw new AppError("Sign-in didn't finish. Try again.", 401, "DEVICE_SESSION");
	}
	if (!allowedWebRedirectUri(input.redirectUri)) {
		throw new AppError("Sign-in didn't finish. Try again.", 400, "DEVICE_SESSION");
	}
	let tokens: IdentityTokenSet;
	try {
		tokens = await exchangeAuthorizationCode(
			input.code,
			input.redirectUri,
			config.ATRIUM_WEB_CLIENT_ID,
			config.ATRIUM_WEB_CLIENT_SECRET,
			input.dpopProof || undefined,
			input.codeVerifier,
		);
	} catch {
		throw new AppError("Sign-in didn't finish. Try again.", 401, "DEVICE_SESSION");
	}
	let claims: Record<string, unknown>;
	try {
		claims = (await verifyJWTToken(tokens.access_token)) as Record<string, unknown>;
	} catch {
		throw new AppError("Sign-in didn't finish. Try again.", 401, "DEVICE_SESSION");
	}
	const userId = typeof claims.sub === "string" ? claims.sub : "";
	if (!userId || userId.length > 128) {
		throw new AppError("Sign-in didn't finish. Try again.", 401, "DEVICE_SESSION");
	}
	const email =
		typeof claims.email === "string" && claims.email.includes("@")
			? claims.email
			: emailFromToken(tokens.id_token);
	const sessionId = sidFromToken(tokens.id_token);
	if (!tokens.access_token && !tokens.refresh_token && !sessionId) {
		throw new AppError("Sign-in didn't finish. Try again.", 401, "DEVICE_SESSION");
	}
	return {
		userId,
		email,
		accessToken: tokens.access_token ?? "",
		refreshToken: tokens.refresh_token ?? "",
		sessionId,
	};
}

function publicLookup(stored: StoredApproval, grant: DeviceLookupView): DevicePublicLookup {
	return {
		user_code: stored.userCode,
		client_name: grant.client_name,
		scopes: grant.scopes.map(scope => ({
			name: scope.name,
			label: scope.label || scope.name,
			description: scope.description,
			optional: scope.optional,
		})),
		status: "pending",
		expires_at: grant.expires_at,
		account: { email: stored.email },
		csrf_token: stored.csrf,
	};
}

function assertPending(grant: DeviceLookupView) {
	if (grant.status === "expired") {
		throw new AppError("That code has expired. Start again from the terminal.", 400, "DEVICE_CODE_EXPIRED");
	}
	if (grant.status !== "pending") {
		throw new AppError(
			"This code was already approved or denied.",
			409,
			"DEVICE_CONFLICT",
		);
	}
	const expiresAt = Date.parse(grant.expires_at);
	if (!Number.isFinite(expiresAt) || expiresAt <= clock()) {
		throw new AppError("That code has expired. Start again from the terminal.", 400, "DEVICE_CODE_EXPIRED");
	}
}

function mapDirectoryError(error: unknown): never {
	if (error instanceof AtriumDeviceConsentError) {
		if (error.oauthError === "expired_token" || error.status === 400 && error.oauthError === "expired_token") {
			throw new AppError("That code has expired. Start again from the terminal.", 400, "DEVICE_CODE_EXPIRED");
		}
		if (error.oauthError === "not_found" || error.status === 404) {
			throw new AppError("That code is invalid or has expired.", 404, "DEVICE_CODE_INVALID");
		}
		if (error.oauthError === "expired_token") {
			throw new AppError("That code has expired. Start again from the terminal.", 400, "DEVICE_CODE_EXPIRED");
		}
		if (error.oauthError === "invalid_request" || error.status === 400) {
			throw new AppError("That code is invalid or has expired.", 400, "DEVICE_CODE_INVALID");
		}
		if (error.oauthError === "access_denied" || error.status === 403) {
			throw new AppError("This account can't approve the device. Sign in again.", 403, "DEVICE_DENIED");
		}
		if (error.oauthError === "invalid_grant" || error.status === 409) {
			throw new AppError("This code was already approved or denied.", 409, "DEVICE_CONFLICT");
		}
		throw new AppError("We couldn't reach sign-in. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
	throw error;
}

function optionalNames(scopes: DeviceScopeView[]): string[] {
	return scopes.filter(scope => scope.optional).map(scope => scope.name);
}

async function bindApproval(
	c: Context,
	login: LoginProof,
	userCode: string,
	grant: DeviceLookupView,
	origin: string,
): Promise<DevicePublicLookup> {
	assertPending(grant);
	const cookie = randomBytes(32).toString("base64url");
	const csrf = randomBytes(32).toString("base64url");
	const grantExpires = Date.parse(grant.expires_at);
	const expiresAt = Math.min(clock() + SESSION_TTL_MS, grantExpires);
	const stored: StoredApproval = {
		userId: login.userId,
		email: login.email,
		userCode,
		accessToken: login.accessToken,
		refreshToken: login.refreshToken,
		sessionId: login.sessionId,
		csrf,
		uaHash: uaHash(c),
		origin,
		optionalScopes: optionalNames(grant.scopes),
		expiresAt,
	};
	await putSession(cookie, stored);
	writeBrowserCookies(c, cookie, csrf, Math.max(1, Math.ceil((expiresAt - clock()) / 1000)));
	return publicLookup(stored, grant);
}

function presentedSession(c: Context, origin: string, userCode: string, csrfHeader: string) {
	const cookie = getCookie(c, APPROVAL_COOKIE) ?? "";
	if (!cookie) {
		throw new AppError("Sign in again to approve this device.", 401, "DEVICE_SESSION");
	}
	return { cookie, origin, userCode, csrfHeader };
}

async function loadBoundSession(
	c: Context,
	origin: string,
	userCode: string,
	csrfHeader: string,
): Promise<{ cookie: string; stored: StoredApproval }> {
	const presented = presentedSession(c, origin, userCode, csrfHeader);
	const stored = await readSession(presented.cookie);
	if (!stored) {
		clearBrowserCookies(c);
		if (await sessionWasUsed(presented.cookie)) {
			throw new AppError("This code was already approved or denied.", 409, "DEVICE_CONFLICT");
		}
		throw new AppError("Sign in again to approve this device.", 401, "DEVICE_SESSION");
	}
	if (stored.userCode !== userCode || stored.origin !== origin || !tokensMatch(stored.uaHash, uaHash(c))) {
		throw new AppError("Sign in again to approve this device.", 401, "DEVICE_SESSION");
	}
	if (!csrfHeader || !tokensMatch(stored.csrf, csrfHeader)) {
		throw new AppError("Refresh this page and try again.", 403, "DEVICE_CSRF");
	}
	return { cookie: presented.cookie, stored };
}

export async function lookupDeviceApproval(c: Context, body: {
	user_code?: unknown;
	code?: unknown;
	code_verifier?: unknown;
	redirect_uri?: unknown;
}): Promise<DevicePublicLookup> {
	const origin = demandOrigin(c);
	const ip = callerIp(c);
	demandRate("lookup", ip);
	const userCode = normalizeDeviceUserCode(typeof body.user_code === "string" ? body.user_code : "");
	if (!userCode) {
		throw new AppError("Enter the code shown in your terminal.", 400, "DEVICE_CODE_INVALID");
	}
	const code = typeof body.code === "string" ? body.code.trim() : "";
	if (code) {
		if (code.length > 512) {
			throw new AppError("Sign-in didn't finish. Try again.", 401, "DEVICE_SESSION");
		}
		const login = await loginFromCode({
			code,
			codeVerifier: typeof body.code_verifier === "string" ? body.code_verifier : "",
			redirectUri: typeof body.redirect_uri === "string" ? body.redirect_uri : "",
			dpopProof: c.req.header("DPoP") ?? "",
		});
		if (!allow(`lookup:user:${login.userId}`, LOOKUP_USER_MAX)) {
			throw new AppError("Too many attempts. Wait a few minutes and try again.", 429, "DEVICE_RATE_LIMITED");
		}
		let grant: DeviceLookupView;
		try {
			grant = await directory.lookup(userCode);
		} catch (error) {
			mapDirectoryError(error);
		}
		return bindApproval(c, login, userCode, grant, origin);
	}

	const csrfHeader = c.req.header("X-CSRF-Token") ?? "";
	const { stored } = await loadBoundSession(c, origin, userCode, csrfHeader);
	if (!allow(`lookup:user:${stored.userId}`, LOOKUP_USER_MAX)) {
		throw new AppError("Too many attempts. Wait a few minutes and try again.", 429, "DEVICE_RATE_LIMITED");
	}
	let grant: DeviceLookupView;
	try {
		grant = await directory.lookup(userCode);
	} catch (error) {
		mapDirectoryError(error);
	}
	assertPending(grant);
	return publicLookup(stored, grant);
}

function optedScopes(stored: StoredApproval, requested: unknown): string[] {
	if (!Array.isArray(requested)) return [];
	const allowed = new Set(stored.optionalScopes);
	const chosen: string[] = [];
	for (const scope of requested) {
		if (typeof scope !== "string" || !allowed.has(scope) || chosen.includes(scope)) continue;
		chosen.push(scope);
	}
	return chosen;
}

export async function decideDeviceApproval(c: Context, body: {
	user_code?: unknown;
	decision?: unknown;
	optional_scopes?: unknown;
}): Promise<{ status: "approved" | "denied"; user_code: string }> {
	const origin = demandOrigin(c);
	const ip = callerIp(c);
	demandRate("decision", ip);
	const userCode = normalizeDeviceUserCode(typeof body.user_code === "string" ? body.user_code : "");
	const decision = body.decision === "approve" || body.decision === "deny" ? body.decision : "";
	if (!userCode || !decision) {
		throw new AppError("Choose approve or deny for the code from your terminal.", 400, "DEVICE_CODE_INVALID");
	}
	const csrfHeader = c.req.header("X-CSRF-Token") ?? "";
	const { cookie, stored } = await loadBoundSession(c, origin, userCode, csrfHeader);
	if (!allow(`decision:user:${stored.userId}`, DECISION_USER_MAX)) {
		throw new AppError("Too many attempts. Wait a few minutes and try again.", 429, "DEVICE_RATE_LIMITED");
	}
	const taken = await takeSession(cookie);
	clearBrowserCookies(c);
	if (!taken || taken.csrf !== stored.csrf || taken.userCode !== userCode || taken.userId !== stored.userId) {
		throw new AppError("This code was already approved or denied.", 409, "DEVICE_CONFLICT");
	}
	const input: DeviceDecisionInput = {
		userCode,
		userId: taken.userId,
		accessToken: taken.accessToken,
		refreshToken: taken.refreshToken,
		sessionId: taken.sessionId,
		optionalScopes: decision === "approve" ? optedScopes(taken, body.optional_scopes) : [],
	};
	try {
		if (decision === "approve") await directory.approve(input);
		else await directory.deny(input);
	} catch (error) {
		mapDirectoryError(error);
	}
	return { status: decision === "approve" ? "approved" : "denied", user_code: userCode };
}
