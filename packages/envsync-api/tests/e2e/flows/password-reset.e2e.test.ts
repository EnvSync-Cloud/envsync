/**
 * A real reset email is redeemed once. The new password works, and the token does not.
 */
import { expect, test } from "bun:test";

import { config } from "@/utils/env";

import { testRequest } from "../../helpers/request";
import { createAtriumTestUser, getAtriumAccessToken } from "../helpers/atrium-bootstrap";
import { checkServiceHealth } from "../helpers/real-auth";

const MAILPIT_URL = process.env.MAILPIT_URL ?? "http://localhost:8025";

test("a reset email can be redeemed once and the new password works", async () => {
	await checkServiceHealth();
	const stamp = crypto.randomUUID().slice(0, 8);
	const email = `reset-${stamp}@test.local`;
	const oldPassword = "E2eTest1!strong";
	const newPassword = "E2eReset2!strong";
	await createAtriumTestUser(
		config.ATRIUM_INTERNAL_URL,
		"atrium",
		config.ATRIUM_MANAGEMENT_CLIENT_ID,
		config.ATRIUM_MANAGEMENT_CLIENT_SECRET,
		{ email, firstName: "Reset", lastName: "Flow", password: oldPassword },
	);

	const forgot = await testRequest("/api/access/password/forgot", {
		method: "POST",
		body: { email },
	});
	expect(forgot.status).toBe(200);
	const forgotBody = await forgot.json<{ status?: string; error?: string }>();
	expect(forgotBody).toEqual({ status: "ok" });
	expect(JSON.stringify(forgotBody)).not.toContain(email);

	const token = await readResetToken(email);
	expect(token.length).toBeGreaterThanOrEqual(16);

	const reset = await testRequest("/api/access/password/reset", {
		method: "POST",
		body: { token, password: newPassword },
	});
	expect(reset.status).toBe(200);
	const resetBody = await reset.json<{ status?: string; token?: string }>();
	expect(resetBody).toEqual({ status: "ok" });
	expect(JSON.stringify(resetBody)).not.toContain(token);

	const reused = await testRequest("/api/access/password/reset", {
		method: "POST",
		body: { token, password: `${newPassword}x` },
	});
	expect(reused.status).toBe(400);
	expect((await reused.json<{ code?: string }>()).code).toBe("INVALID_TOKEN");

	await expect(passwordGrant(email, oldPassword)).rejects.toThrow();
	const access = await passwordGrant(email, newPassword);
	expect(access.length).toBeGreaterThan(0);
});

async function passwordGrant(email: string, password: string): Promise<string> {
	return getAtriumAccessToken(
		config.ATRIUM_INTERNAL_URL,
		"atrium",
		config.ATRIUM_API_CLIENT_ID,
		config.ATRIUM_API_CLIENT_SECRET,
		email,
		password,
	);
}

async function readResetToken(email: string): Promise<string> {
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
		const token = await findResetToken(email);
		if (token) return token;
		await new Promise(resolve => setTimeout(resolve, 500));
	}
	throw new Error(`Mailpit has no password reset message for ${email}`);
}

async function findResetToken(email: string): Promise<string> {
	const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
	if (!search.ok) throw new Error(`Mailpit search failed: ${search.status}`);
	const body = await search.json() as { messages?: Array<{ ID?: string; id?: string }> };
	for (const message of body.messages ?? []) {
		const id = message.ID ?? message.id;
		if (!id) continue;
		const detail = await fetch(`${MAILPIT_URL}/api/v1/message/${id}`);
		if (!detail.ok) continue;
		const payload = await detail.json() as { HTML?: string; Text?: string };
		const haystack = `${payload.HTML ?? ""}\n${payload.Text ?? ""}`;
		const match = haystack.match(/[?&]token=([A-Za-z0-9_-]{16,512})/);
		if (match?.[1]) return match[1];
	}
	return "";
}
