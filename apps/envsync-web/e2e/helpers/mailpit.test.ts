import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";

import { renderMailContent } from "../../../../packages/envsync-api/src/libs/mail/templates/base/index.ts";

import { extractInviteFromMessage } from "./mailpit";

const token = "a".repeat(64);

describe("invite links in Mailpit", () => {
	test("reads a hosted invite after Mustache escapes the href", async () => {
		const url = `http://localhost:8002/auth?invite_code=${token}`;
		const template = readFileSync(
			new URL("../../../../packages/envsync-api/src/libs/mail/templates/html/user-onboarding-invite.html", import.meta.url),
			"utf8",
		);
		const html = await renderMailContent(template, { accept_link: url, org_name: "EnvSync UI" });
		expect(html).toContain("&#x3D;");
		expect(html).not.toContain(`invite_code=${token}`);

		const invite = extractInviteFromMessage("msg-1", "member@envsync.local", { HTML: html }, "user");
		expect(invite).toEqual({
			url,
			kind: "user",
			messageId: "msg-1",
			recipient: "member@envsync.local",
		});
	});

	test("reads a self-hosted accept-invite path", () => {
		const url = `https://app.example.com/accept-invite/${token}`;
		const html = `<a href="${url.replaceAll("/", "&#x2F;")}">Join</a>`;
		const invite = extractInviteFromMessage("msg-2", "member@envsync.local", { HTML: html }, "user");
		expect(invite?.url).toBe(url);
	});
});
