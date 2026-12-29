/**
 * Deterministic PII / secret redaction for AI gateway outbound prompts.
 *
 * Never log the input to this module. Callers persist or forward only the
 * redacted output. Placeholders are stable so tests and captures can assert
 * on them without seeing the original values.
 */

export const PII_PLACEHOLDERS = {
	email: "[REDACTED_EMAIL]",
	card: "[REDACTED_CARD]",
	ssn: "[REDACTED_SSN]",
	phone: "[REDACTED_PHONE]",
	secret: "[REDACTED_SECRET]",
} as const;

export type PiiKind = keyof typeof PII_PLACEHOLDERS;

export type PiiRedactionResult = {
	text: string;
	detected: boolean;
	kinds: PiiKind[];
};

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const CARD_RE = /\b(?:\d[ -]*?){13,19}\b/g;
const US_PHONE_RE = /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}\b/g;
const INTL_PHONE_RE = /\+\d{7,15}\b/g;
const OPENAI_KEY_RE = /\bsk-[A-Za-z0-9_-]{10,}\b/g;
const GITHUB_PAT_RE = /\bghp_[A-Za-z0-9]{20,}\b/g;
const AWS_ACCESS_KEY_RE = /\bAKIA[0-9A-Z]{16}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._\-+=/]{8,}/gi;

function uniqueKinds(kinds: PiiKind[]): PiiKind[] {
	return [...new Set(kinds)];
}

/** Luhn checksum. Rejects strings that are not 13–19 digits. */
export function luhnValid(digits: string): boolean {
	if (!/^\d{13,19}$/.test(digits)) return false;
	let sum = 0;
	let doubleIt = false;
	for (let i = digits.length - 1; i >= 0; i--) {
		let n = Number(digits[i]);
		if (doubleIt) {
			n *= 2;
			if (n > 9) n -= 9;
		}
		sum += n;
		doubleIt = !doubleIt;
	}
	return sum % 10 === 0;
}

function digitsOnly(value: string): string {
	return value.replace(/\D/g, "");
}

function replaceAll(text: string, pattern: RegExp, replacement: string): { text: string; hit: boolean } {
	pattern.lastIndex = 0;
	const next = text.replace(pattern, replacement);
	pattern.lastIndex = 0;
	return { text: next, hit: next !== text };
}

/**
 * Redact PII and common secret prefixes from a single string.
 * Secrets run first so token-shaped values are not reclassified as email/phone.
 */
export function redactPii(input: string): PiiRedactionResult {
	if (!input) return { text: input, detected: false, kinds: [] };
	let text = input;
	const kinds: PiiKind[] = [];

	let step = replaceAll(text, OPENAI_KEY_RE, PII_PLACEHOLDERS.secret);
	text = step.text;
	if (step.hit) kinds.push("secret");
	step = replaceAll(text, GITHUB_PAT_RE, PII_PLACEHOLDERS.secret);
	text = step.text;
	if (step.hit) kinds.push("secret");
	step = replaceAll(text, AWS_ACCESS_KEY_RE, PII_PLACEHOLDERS.secret);
	text = step.text;
	if (step.hit) kinds.push("secret");
	step = replaceAll(text, BEARER_RE, PII_PLACEHOLDERS.secret);
	text = step.text;
	if (step.hit) kinds.push("secret");

	const withCards = text.replace(CARD_RE, match => {
		const digits = digitsOnly(match);
		if (!luhnValid(digits)) return match;
		kinds.push("card");
		return PII_PLACEHOLDERS.card;
	});
	text = withCards;

	step = replaceAll(text, SSN_RE, PII_PLACEHOLDERS.ssn);
	text = step.text;
	if (step.hit) kinds.push("ssn");

	step = replaceAll(text, EMAIL_RE, PII_PLACEHOLDERS.email);
	text = step.text;
	if (step.hit) kinds.push("email");

	step = replaceAll(text, US_PHONE_RE, PII_PLACEHOLDERS.phone);
	text = step.text;
	if (step.hit) kinds.push("phone");
	step = replaceAll(text, INTL_PHONE_RE, PII_PLACEHOLDERS.phone);
	text = step.text;
	if (step.hit) kinds.push("phone");

	const unique = uniqueKinds(kinds);
	return { text, detected: unique.length > 0, kinds: unique };
}

function redactUnknown(value: unknown, kinds: PiiKind[]): unknown {
	if (typeof value === "string") {
		const result = redactPii(value);
		for (const kind of result.kinds) kinds.push(kind);
		return result.text;
	}
	if (Array.isArray(value)) return value.map(item => redactUnknown(item, kinds));
	if (value && typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
			out[key] = redactUnknown(inner, kinds);
		}
		return out;
	}
	return value;
}

export type ChatBodyRedaction = {
	body: Record<string, unknown>;
	detected: boolean;
	kinds: PiiKind[];
};

/**
 * Redact string leaves on a chat-completions JSON body (messages, prompt, input).
 * Returns a new object; the input is not mutated.
 */
export function redactChatBody(body: Record<string, unknown>): ChatBodyRedaction {
	const kinds: PiiKind[] = [];
	const clone = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
	if ("messages" in clone) clone.messages = redactUnknown(clone.messages, kinds);
	if ("prompt" in clone) clone.prompt = redactUnknown(clone.prompt, kinds);
	if ("input" in clone) clone.input = redactUnknown(clone.input, kinds);
	const unique = uniqueKinds(kinds);
	return { body: clone, detected: unique.length > 0, kinds: unique };
}

function collectText(value: unknown, parts: string[]): void {
	if (typeof value === "string") {
		if (value) parts.push(value);
		return;
	}
	if (Array.isArray(value)) {
		for (const item of value) collectText(item, parts);
		return;
	}
	if (value && typeof value === "object") {
		const row = value as Record<string, unknown>;
		if (typeof row.content === "string" || Array.isArray(row.content) || (row.content && typeof row.content === "object")) {
			collectText(row.content, parts);
		}
		if (typeof row.text === "string") parts.push(row.text);
		if (typeof row.prompt === "string") parts.push(row.prompt);
	}
}

export const PROMPT_CAPTURE_MAX_CHARS = 4000;

export function boundCapture(text: string, max = PROMPT_CAPTURE_MAX_CHARS): string {
	if (text.length <= max) return text;
	return text.slice(0, max);
}

/** Flatten user-facing prompt text from a chat-completions body. */
export function extractPromptText(body: Record<string, unknown>): string {
	const parts: string[] = [];
	if (body.messages !== undefined) collectText(body.messages, parts);
	else if (body.prompt !== undefined) collectText(body.prompt, parts);
	else if (body.input !== undefined) collectText(body.input, parts);
	return parts.join("\n");
}

/** Flatten a short assistant summary from an upstream chat-completions payload. */
export function extractResponseSummary(payload: unknown): string {
	if (!payload || typeof payload !== "object") return "";
	const row = payload as Record<string, unknown>;
	const parts: string[] = [];
	if (Array.isArray(row.choices)) {
		for (const choice of row.choices) {
			if (!choice || typeof choice !== "object") continue;
			const message = (choice as { message?: unknown }).message;
			if (message && typeof message === "object") {
				collectText((message as { content?: unknown }).content, parts);
			}
			const text = (choice as { text?: unknown }).text;
			if (typeof text === "string") parts.push(text);
		}
	}
	if (parts.length === 0 && row.content !== undefined) collectText(row.content, parts);
	return parts.join("\n");
}
