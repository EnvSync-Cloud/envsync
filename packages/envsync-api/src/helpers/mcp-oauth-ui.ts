import { AppError } from "@/libs/errors";

const BLOCKED_REDIRECT_PROTOCOLS = new Set(["javascript:", "data:", "file:", "blob:", "vbscript:"]);

/**
 * Absolute URL Atrium already bound to the authorization request.
 * javascript:, data:, and credentialed URLs are refused before the browser sees them.
 * Custom app schemes stay allowed because native MCP clients register those redirect URIs.
 */
export function safeOAuthRedirect(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (!trimmed || trimmed.length > 4096) return null;
	let parsed: URL;
	try {
		parsed = new URL(trimmed);
	} catch {
		return null;
	}
	if (BLOCKED_REDIRECT_PROTOCOLS.has(parsed.protocol)) return null;
	if (parsed.username || parsed.password) return null;
	return trimmed;
}

export function hostedLoginBody(input: { flow: string; username: string; password: string }) {
	return {
		flow: input.flow,
		username: input.username,
		password: input.password,
	};
}

export function hostedConsentBody(input: {
	flow: string;
	decision: "approve" | "deny";
	scopes?: string[];
	organization?: string;
}) {
	return {
		flow: input.flow,
		decision: input.decision,
		scopes: input.scopes ?? [],
		organization: input.organization ?? "",
	};
}

export interface HostedOAuthProxyOptions {
	baseUrl: string;
	apiSecret: string;
	fetchImpl?: typeof fetch;
}

/**
 * Confidential call to Atrium's hosted OAuth API. The browser never sees the API secret.
 * `redirect_uri` is not a field this function adds. Callers pass the body from the
 * field pickers above.
 */
export async function postHostedOAuth(
	options: HostedOAuthProxyOptions,
	path: string,
	body: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
	const secret = options.apiSecret.trim();
	const base = options.baseUrl.replace(/\/$/, "");
	if (!secret || !base) {
		throw new AppError("Hosted MCP OAuth UI is not configured", 404, "HOSTED_OAUTH_DISABLED");
	}
	if (Object.prototype.hasOwnProperty.call(body, "redirect_uri")) {
		throw new AppError("redirect_uri is not accepted from the hosted UI", 400, "HOSTED_OAUTH_REDIRECT");
	}
	const fetchImpl = options.fetchImpl ?? fetch;
	let response: Response;
	try {
		response = await fetchImpl(`${base}/oauth/hosted/${path}`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${secret}`,
			},
			body: JSON.stringify(body),
		});
	} catch (error) {
		throw new AppError(
			`Atrium hosted oauth unreachable: ${error instanceof Error ? error.message : String(error)}`,
			502,
			"ATRIUM_UNREACHABLE",
		);
	}
	const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
	const result = payload && typeof payload === "object" ? { ...payload } : {};
	if ("redirect_to" in result) {
		const safe = safeOAuthRedirect(result.redirect_to);
		if (!safe) {
			throw new AppError("Atrium returned an unsafe redirect", 502, "HOSTED_OAUTH_REDIRECT");
		}
		result.redirect_to = safe;
	}
	return { status: response.status, body: result };
}
