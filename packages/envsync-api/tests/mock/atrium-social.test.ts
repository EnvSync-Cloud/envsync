import { afterEach, expect, test } from "bun:test";

import { exchangeAtriumSocialTicket } from "@/helpers/atrium-social";
import { membershipExchangeError, MissingDirectoryMembershipError } from "@/services/user.service";
import { config } from "@/utils/env";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function payload(provider: "google" | "github") {
	return {
		provider,
		user_id: "directory-user",
		subject: provider === "google" ? "google-sub" : "11423",
		email: "ada@example.com",
		email_verified: true,
		given_name: "Ada",
		family_name: "Lovelace",
		error_code: "",
	};
}

test.each(["google", "github"] as const)("exchanges a %s ticket with Atrium", async (provider) => {
	const seen: Array<{ url: string; body?: string }> = [];
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		seen.push({ url: String(input), body: typeof init?.body === "string" ? init.body : undefined });
		return new Response(JSON.stringify(payload(provider)), {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
	}) as typeof fetch;

	const result = await exchangeAtriumSocialTicket("ticket-1");
	expect(result.provider).toBe(provider);
	expect(result.email_verified).toBe(true);
	expect(seen).toEqual([
		{
			url: `${config.ATRIUM_INTERNAL_URL.replace(/\/$/, "")}/login/social/ticket/exchange`,
			body: JSON.stringify({ ticket: "ticket-1" }),
		},
	]);
});

test("a used social ticket is rejected", async () => {
	globalThis.fetch = (async () => new Response("missing", { status: 404 })) as typeof fetch;
	await expect(exchangeAtriumSocialTicket("spent")).rejects.toMatchObject({ code: "SOCIAL_TICKET_INVALID" });
});

test("a directory subject with no organization does not reach the dashboard", () => {
	const error = new MissingDirectoryMembershipError("directory-user-secret");
	expect(membershipExchangeError(error)).toEqual({
		error: "This account isn't in an organization yet.",
		code: "NO_ORGANIZATION",
	});
	expect(membershipExchangeError(error)?.error).not.toContain("directory-user-secret");
	expect(membershipExchangeError(new Error("other"))).toBeNull();
});
