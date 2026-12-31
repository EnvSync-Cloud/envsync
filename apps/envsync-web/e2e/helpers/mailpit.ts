import { mkdirSync, writeFileSync } from "node:fs";

import { getArtifactPath, getUiHarnessConfig } from "./config";

export interface InboxMessageRef {
	id: string;
	subject?: string;
	raw: Record<string, unknown>;
}

export interface InviteLink {
	url: string;
	kind: "org" | "user";
	messageId: string;
	recipient: string;
}

export interface SignupOtpMail {
	code: string;
	messageId: string;
	recipient: string;
}

export interface MailpitAdapter {
	listMessages(): Promise<InboxMessageRef[]>;
	waitForInviteLink(recipient: string, kind?: InviteLink["kind"]): Promise<InviteLink>;
	waitForSignupOtp(recipient: string): Promise<SignupOtpMail>;
}

// Invite links the API emits (see packages/envsync-api/src/helpers/invite-links.ts):
//   Hosted     → `${LANDING_PAGE_URL}/auth?invite_code=<code>` for org *and* user.
//   Self-host  → `${DASHBOARD_URL}/accept-invite/<code>` for both.
// We treat the two shapes as interchangeable per kind — a given deployment only
// uses one at a time, and the mail body only ever contains one URL.
const INVITE_PATTERN = {
	hostedAny: /https?:\/\/[^\s"'<>]+\/auth\?[^\s"'<>]*invite_code=[A-Za-z0-9_-]+/i,
	selfhostedAny: /https?:\/\/[^\s"'<>]+\/accept-invite\/[A-Za-z0-9_-]+/i,
};

const INVITE_PATTERNS = {
	org: [INVITE_PATTERN.hostedAny, INVITE_PATTERN.selfhostedAny],
	user: [INVITE_PATTERN.hostedAny, INVITE_PATTERN.selfhostedAny],
} as const;

function ensureArtifactDir() {
	mkdirSync(getArtifactPath("mailpit"), { recursive: true });
}

function normalizeRecipient(value: string) {
	return value.trim().toLowerCase();
}

function collectStrings(input: unknown, values: string[] = []): string[] {
	if (typeof input === "string") {
		values.push(input);
		return values;
	}

	if (Array.isArray(input)) {
		for (const entry of input) {
			collectStrings(entry, values);
		}
		return values;
	}

	if (input && typeof input === "object") {
		for (const value of Object.values(input)) {
			collectStrings(value, values);
		}
	}

	return values;
}

/**
 * Mustache escapes the accept link (`/` → `&#x2F;`, `=` → `&#x3D;`). A browser
 * decodes that inside `href`. The matcher looks for a raw `=`, so decode
 * entities before wiping colors, which also start with `#`.
 */
function unescapeMail(value: string) {
	const character = (codePoint: number) =>
		Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
			? String.fromCodePoint(codePoint)
			: "";
	return value
		.replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => character(Number.parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, dec: string) => character(Number.parseInt(dec, 10)))
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

/** Everything in the mail, with links that work. Colors go, because they look like codes. */
function readable(message: Record<string, unknown>) {
	return unescapeMail(collectStrings(message).join("\n")).replace(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi, "");
}

function recipientMatches(message: Record<string, unknown>, recipient: string) {
	const needle = normalizeRecipient(recipient);
	return collectStrings(message).some(value => value.toLowerCase().includes(needle));
}

async function fetchJson<T>(url: string) {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Mailpit request failed: ${response.status} ${response.statusText} for ${url}`);
	}
	return response.json() as Promise<T>;
}

async function fetchMessageDetail(messageId: string) {
	const { mailpitUrl } = getUiHarnessConfig();
	const candidates = [
		`${mailpitUrl}/api/v1/message/${messageId}`,
		`${mailpitUrl}/api/v1/messages/${messageId}`,
	];

	for (const url of candidates) {
		try {
			return await fetchJson<Record<string, unknown>>(url);
		} catch {
			// Try the next endpoint shape.
		}
	}

	throw new Error(`Unable to fetch Mailpit message detail for ${messageId}`);
}

function firstMatch(haystack: string, patterns: readonly RegExp[]): string | null {
	for (const pattern of patterns) {
		const match = haystack.match(pattern);
		if (match) return match[0];
	}
	return null;
}

export function extractInviteFromMessage(
	messageId: string,
	recipient: string,
	message: Record<string, unknown>,
	kind?: InviteLink["kind"],
): InviteLink | null {
	const haystack = readable(message);

	if (kind) {
		const url = firstMatch(haystack, INVITE_PATTERNS[kind]);
		if (!url) return null;
		return { url, kind, messageId, recipient };
	}

	for (const nextKind of Object.keys(INVITE_PATTERNS) as InviteLink["kind"][]) {
		const url = firstMatch(haystack, INVITE_PATTERNS[nextKind]);
		if (url) {
			return { url, kind: nextKind, messageId, recipient };
		}
	}

	return null;
}

async function writeInboxSnapshot(recipient: string, payload: unknown) {
	ensureArtifactDir();
	const safeRecipient = recipient.replace(/[^a-zA-Z0-9._-]+/g, "_");
	const filePath = getArtifactPath("mailpit", `${safeRecipient}-${Date.now()}.json`);
	writeFileSync(filePath, JSON.stringify(payload, null, 2));
	return filePath;
}

export class LocalMailpitAdapter implements MailpitAdapter {
	async listMessages(): Promise<InboxMessageRef[]> {
		const { mailpitUrl } = getUiHarnessConfig();
		const payload = await fetchJson<{ messages?: Array<Record<string, unknown>> }>(`${mailpitUrl}/api/v1/messages`);
		return (payload.messages ?? []).map((message, index) => {
			const id = String(message.ID ?? message.id ?? message.MessageID ?? index);
			return {
				id,
				subject: String(message.Subject ?? message.subject ?? ""),
				raw: message,
			};
		});
	}

	async waitForInviteLink(recipient: string, kind?: InviteLink["kind"]): Promise<InviteLink> {
		const config = getUiHarnessConfig();
		const startedAt = Date.now();
		let lastInboxPayload: unknown = null;

		while (Date.now() - startedAt < config.mailpitPollTimeoutMs) {
			const inboxPayload = await fetchJson<Record<string, unknown>>(`${config.mailpitUrl}/api/v1/messages`);
			lastInboxPayload = inboxPayload;
			const messages = Array.isArray(inboxPayload.messages) ? inboxPayload.messages : [];

			for (const message of messages) {
				if (!recipientMatches(message as Record<string, unknown>, recipient)) {
					continue;
				}

				const messageId = String(
					(message as Record<string, unknown>).ID ??
					(message as Record<string, unknown>).id ??
					(message as Record<string, unknown>).MessageID,
				);
				if (!messageId) {
					continue;
				}

				const detail = await fetchMessageDetail(messageId);
				const invite = extractInviteFromMessage(messageId, recipient, detail, kind);
				if (invite) {
					return invite;
				}
			}

			await new Promise(resolve => setTimeout(resolve, config.mailpitPollIntervalMs));
		}

		const snapshotPath = await writeInboxSnapshot(recipient, lastInboxPayload);
		throw new Error(
			`Timed out waiting for ${kind ?? "invite"} email for ${recipient}. Inbox snapshot: ${snapshotPath}`,
		);
	}

	async waitForSignupOtp(recipient: string): Promise<SignupOtpMail> {
		const config = getUiHarnessConfig();
		const startedAt = Date.now();
		let lastInboxPayload: unknown = null;
		const codePattern = /\b(\d{6})\b/;

		while (Date.now() - startedAt < config.mailpitPollTimeoutMs) {
			const inboxPayload = await fetchJson<Record<string, unknown>>(`${config.mailpitUrl}/api/v1/messages`);
			lastInboxPayload = inboxPayload;
			const messages = Array.isArray(inboxPayload.messages) ? inboxPayload.messages : [];

			for (const message of messages) {
				if (!recipientMatches(message as Record<string, unknown>, recipient)) {
					continue;
				}
				const subject = String(
					(message as Record<string, unknown>).Subject ??
					(message as Record<string, unknown>).subject ??
					"",
				);
				if (subject && !/envsync code/i.test(subject)) {
					continue;
				}
				const messageId = String(
					(message as Record<string, unknown>).ID ??
					(message as Record<string, unknown>).id ??
					(message as Record<string, unknown>).MessageID,
				);
				if (!messageId) continue;
				const detail = await fetchMessageDetail(messageId);
				const haystack = readable(detail).replace(/<[^>]+>/g, " ");
				const match = haystack.match(codePattern);
				if (match?.[1]) {
					return { code: match[1], messageId, recipient };
				}
			}

			await new Promise(resolve => setTimeout(resolve, config.mailpitPollIntervalMs));
		}

		const snapshotPath = await writeInboxSnapshot(recipient, lastInboxPayload);
		throw new Error(`Timed out waiting for signup OTP for ${recipient}. Inbox snapshot: ${snapshotPath}`);
	}
}

export const mailpit = new LocalMailpitAdapter();
