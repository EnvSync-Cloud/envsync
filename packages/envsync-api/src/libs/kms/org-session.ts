import { AppError } from "@/libs/errors";

export const MINIKMS_BOOTSTRAP_SESSION_HEADER = "x-minikms-bootstrap-session";
export const MINIKMS_BOOTSTRAP_MEMBER_SERIAL_HEADER = "x-minikms-member-serial";

export interface OrgBootstrapSession {
	token: string;
	memberSerial: string;
}

interface MetadataLookup {
	get(name: string): Array<string | Buffer>;
}

const sessions = new Map<string, OrgBootstrapSession>();

function metadataValue(metadata: MetadataLookup, name: string): string {
	const value = metadata.get(name)[0];
	if (typeof value === "string") {
		return value.trim();
	}
	if (value) {
		return value.toString("utf8").trim();
	}
	return "";
}

/**
 * Read the one-time admin session CreateOrgCA returns in response headers.
 * An empty token means the organization already existed and no session was minted.
 */
export function bootstrapSessionFromMetadata(metadata: MetadataLookup | undefined): OrgBootstrapSession | undefined {
	if (!metadata) {
		return undefined;
	}
	const token = metadataValue(metadata, MINIKMS_BOOTSTRAP_SESSION_HEADER);
	if (!token) {
		return undefined;
	}
	return {
		token,
		memberSerial: metadataValue(metadata, MINIKMS_BOOTSTRAP_MEMBER_SERIAL_HEADER),
	};
}

/** A token with no exp claim is kept. An exp within the next minute is treated as missing. */
export function bootstrapSessionUsable(token: string, nowMs = Date.now()): boolean {
	const exp = readJwtExp(token);
	if (exp === undefined) return true;
	return exp * 1000 > nowMs + 60_000;
}

function readJwtExp(token: string): number | undefined {
	const part = token.split(".")[1];
	if (!part) return undefined;
	try {
		const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: unknown };
		return typeof payload.exp === "number" ? payload.exp : undefined;
	} catch {
		return undefined;
	}
}

/** Remember a session for this process. A blank or expired token does not replace a stored one. */
export function rememberOrgBootstrapSession(orgId: string, token: string, memberSerial: string): boolean {
	if (!orgId || !token.trim() || !bootstrapSessionUsable(token)) {
		return false;
	}
	sessions.set(orgId, { token, memberSerial });
	return true;
}

/** A vault call needs a live org session. An anonymous miniKMS call is not a fallback. */
export function requireUsableOrgSession(session: OrgBootstrapSession | undefined): OrgBootstrapSession {
	if (!session?.token || !bootstrapSessionUsable(session.token)) {
		throw new AppError(
			"miniKMS session is not available.",
			503,
			"MINIKMS_SESSION_UNAVAILABLE",
		);
	}
	return session;
}

const grpcUnauthenticated = 16;
const grpcUnavailable = 14;

/** Map a miniKMS auth or transport failure to a client error instead of an unhandled 500. */
export function asMinikmsSessionError(error: unknown): unknown {
	if (error instanceof AppError) {
		return error;
	}
	if (!(error instanceof Error) || !("code" in error)) {
		return error;
	}
	const code = (error as { code?: number }).code;
	if (code === grpcUnauthenticated || code === grpcUnavailable) {
		return new AppError(
			"miniKMS session is not available.",
			503,
			"MINIKMS_SESSION_UNAVAILABLE",
		);
	}
	return error;
}

export function peekOrgBootstrapSession(orgId: string): OrgBootstrapSession | undefined {
	const session = sessions.get(orgId);
	if (!session || !bootstrapSessionUsable(session.token)) {
		return undefined;
	}
	return session;
}

export async function orgBootstrapSession(orgId: string): Promise<OrgBootstrapSession | undefined> {
	if (!orgId) {
		return undefined;
	}
	const cached = sessions.get(orgId);
	if (cached) {
		if (bootstrapSessionUsable(cached.token)) return cached;
		sessions.delete(orgId);
	}
	try {
		const store = await import("./org-session-store");
		const loaded = await store.loadOrgBootstrapSession(orgId);
		if (!loaded?.token || !bootstrapSessionUsable(loaded.token)) {
			return undefined;
		}
		sessions.set(orgId, loaded);
		return loaded;
	} catch {
		return undefined;
	}
}

export async function saveOrgBootstrapSession(orgId: string): Promise<void> {
	const session = sessions.get(orgId);
	if (!session || !bootstrapSessionUsable(session.token)) {
		return;
	}
	const store = await import("./org-session-store");
	await store.saveOrgBootstrapSession(orgId, session);
}
