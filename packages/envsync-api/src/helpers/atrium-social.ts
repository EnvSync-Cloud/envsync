import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";

/**
 * Payload returned by Atrium's `POST /login/social/ticket/exchange`. Mirrors
 * the JSON shape the atrium web controller emits — see atrium
 * `internal/controller/web.go` `HandleSocialTicketExchange`.
 */
export interface AtriumSocialTicketPayload {
	provider: string;
	user_id: string;
	subject: string;
	email: string;
	email_verified: boolean;
	given_name: string;
	family_name: string;
	error_code: string;
}

/**
 * Exchange a one-shot social ticket with Atrium over the cluster-internal
 * URL. Landing never calls Atrium's exchange endpoint directly — doing it
 * here gives us one trust boundary (our API) and avoids a cross-origin
 * fetch whose CORS mode would force us to keep the Atrium exchange public
 * even for internal traffic.
 */
export async function exchangeAtriumSocialTicket(
	ticket: string,
): Promise<AtriumSocialTicketPayload> {
	const base = config.ATRIUM_INTERNAL_URL.replace(/\/$/, "");
	const url = `${base}/login/social/ticket/exchange`;
	let response: Response;
	try {
		response = await fetch(url, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ ticket }),
		});
	} catch (error) {
		throw new AppError(
			`Atrium ticket exchange unreachable: ${error instanceof Error ? error.message : String(error)}`,
			502,
			"ATRIUM_UNREACHABLE",
		);
	}
	if (response.status === 404) {
		throw new AppError("Social ticket is invalid, used, or expired", 400, "SOCIAL_TICKET_INVALID");
	}
	if (!response.ok) {
		throw new AppError(
			`Atrium ticket exchange failed with status ${response.status}`,
			502,
			"ATRIUM_TICKET_EXCHANGE_FAILED",
		);
	}
	const body = (await response.json().catch(() => null)) as AtriumSocialTicketPayload | null;
	if (!body) {
		throw new AppError("Atrium returned an invalid ticket payload", 502, "ATRIUM_TICKET_INVALID_RESPONSE");
	}
	return {
		provider: body.provider ?? "",
		user_id: body.user_id ?? "",
		subject: body.subject ?? "",
		email: body.email ?? "",
		email_verified: Boolean(body.email_verified),
		given_name: body.given_name ?? "",
		family_name: body.family_name ?? "",
		error_code: body.error_code ?? "",
	};
}
