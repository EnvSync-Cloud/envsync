import { managementToken } from "@/helpers/atrium-management";
import { AppError } from "@/libs/errors";
import infoLogs, { LogTypes } from "@/libs/logger";
import { config } from "@/utils/env";

/**
 * Confidential Atrium device endpoints. The browser never calls these.
 * Management bearer tokens, device_code, and user tokens stay in this process.
 */

const LOOKUP_PATH = "/api/devices/lookup";
const APPROVE_PATH = "/api/devices/consent/approve";
const DENY_PATH = "/api/devices/deny";

export interface DeviceScopeView {
	name: string;
	label: string;
	description: string;
	optional: boolean;
}

export interface DeviceLookupView {
	user_code: string;
	client_id: string;
	client_name: string;
	scopes: DeviceScopeView[];
	status: string;
	expires_at: string;
}

export interface DeviceDecisionInput {
	userCode: string;
	userId: string;
	accessToken: string;
	refreshToken: string;
	sessionId: string;
	optionalScopes?: string[];
}

export interface DeviceDecisionView {
	status: "approved" | "denied";
	user_code: string;
	client_id: string;
	scopes?: string[];
}

export class AtriumDeviceConsentError extends Error {
	readonly status: number;
	readonly oauthError: string;

	constructor(status: number, oauthError: string) {
		super(`Atrium device consent failed: ${status}`);
		this.name = "AtriumDeviceConsentError";
		this.status = status;
		this.oauthError = oauthError;
	}
}

function internalBase() {
	return config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
}

function logFailure(path: string, category: string, status?: number) {
	const statusPart = status != null ? ` status=${status}` : "";
	infoLogs(
		`Atrium device consent failed: POST ${path} category=${category}${statusPart}`,
		LogTypes.ERROR,
		"Identity",
	);
}

const SAFE_ERRORS = new Set([
	"invalid_request",
	"expired_token",
	"access_denied",
	"not_found",
	"invalid_grant",
	"server_error",
]);

async function readOAuthError(res: Response): Promise<string> {
	const raw = await res.text();
	try {
		const body = raw ? (JSON.parse(raw) as { error?: unknown }) : null;
		const code = typeof body?.error === "string" ? body.error : "";
		return SAFE_ERRORS.has(code) ? code : "";
	} catch {
		return "";
	}
}

async function managementPost(path: string, body: unknown): Promise<unknown> {
	let token: string;
	try {
		token = await managementToken();
	} catch (error) {
		const match = error instanceof Error
			? /Atrium management token request failed: (\d{3})\b/.exec(error.message)
			: null;
		logFailure(path, "management_token", match ? Number(match[1]) : undefined);
		throw new AppError("We couldn't reach sign-in. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
	let res: Response;
	try {
		res = await fetch(`${internalBase()}${path}`, {
			method: "POST",
			redirect: "error",
			cache: "no-store",
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json",
				"Content-Type": "application/json",
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(10_000),
		});
	} catch {
		logFailure(path, "request_failed");
		throw new AppError("We couldn't reach sign-in. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
	if (!res.ok) {
		const oauthError = await readOAuthError(res);
		logFailure(path, oauthError || "http", res.status);
		throw new AtriumDeviceConsentError(res.status, oauthError);
	}
	const text = await res.text();
	if (text.length > 64_000) {
		logFailure(path, "response_too_large", res.status);
		throw new AppError("We couldn't reach sign-in. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
	try {
		return text ? (JSON.parse(text) as unknown) : null;
	} catch {
		logFailure(path, "not_json", res.status);
		throw new AppError("We couldn't reach sign-in. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
}

function text(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	const trimmed = value.trim();
	return trimmed.length > max ? "" : trimmed;
}

function scopeView(value: unknown): DeviceScopeView | null {
	if (!value || typeof value !== "object") return null;
	const row = value as Record<string, unknown>;
	const name = text(row.name, 64);
	if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(name)) return null;
	return {
		name,
		label: text(row.label, 160),
		description: text(row.description, 400),
		optional: row.optional === true,
	};
}

/** Keep the public fields. Drop device_code, tokens, and anything else. */
export function parseDeviceLookup(body: unknown, userCode: string): DeviceLookupView {
	if (!body || typeof body !== "object") {
		throw new AppError("We couldn't check that code. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
	const row = body as Record<string, unknown>;
	const scopes = Array.isArray(row.scopes)
		? row.scopes.flatMap(scope => {
			const parsed = scopeView(scope);
			return parsed ? [parsed] : [];
		})
		: [];
	const status = text(row.status, 32);
	const expiresAt = text(row.expires_at, 64);
	if (!status || !expiresAt) {
		throw new AppError("We couldn't check that code. Try again.", 502, "DEVICE_UNAVAILABLE");
	}
	return {
		user_code: userCode,
		client_id: text(row.client_id, 128),
		client_name: text(row.client_name, 160) || "An application",
		scopes,
		status,
		expires_at: expiresAt,
	};
}

export function parseDeviceDecision(body: unknown, fallback: "approved" | "denied"): DeviceDecisionView {
	const row = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
	const status = text(row.status, 32) === "denied" ? "denied" : fallback;
	const scopes = Array.isArray(row.scopes)
		? row.scopes.flatMap(scope => (typeof scope === "string" && scope.length <= 64 ? [scope] : []))
		: undefined;
	return {
		status,
		user_code: text(row.user_code, 64),
		client_id: text(row.client_id, 128),
		...(scopes ? { scopes } : {}),
	};
}

export async function lookupAtriumDevice(userCode: string): Promise<DeviceLookupView> {
	const body = await managementPost(LOOKUP_PATH, { user_code: userCode });
	return parseDeviceLookup(body, userCode);
}

export async function approveAtriumDevice(input: DeviceDecisionInput): Promise<DeviceDecisionView> {
	const body = await managementPost(APPROVE_PATH, decisionBody(input));
	return parseDeviceDecision(body, "approved");
}

export async function denyAtriumDevice(input: DeviceDecisionInput): Promise<DeviceDecisionView> {
	const body = await managementPost(DENY_PATH, decisionBody(input, false));
	return parseDeviceDecision(body, "denied");
}

function decisionBody(input: DeviceDecisionInput, includeScopes = true) {
	const body: Record<string, unknown> = {
		user_code: input.userCode,
		user_id: input.userId,
	};
	if (input.accessToken) body.access_token = input.accessToken;
	if (input.refreshToken) body.refresh_token = input.refreshToken;
	if (input.sessionId) body.session_id = input.sessionId;
	if (includeScopes) body.optional_scopes = input.optionalScopes ?? [];
	return body;
}
