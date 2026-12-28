import { describe, expect, test } from "bun:test";

import {
	extractPromptText,
	extractResponseSummary,
	luhnValid,
	PII_PLACEHOLDERS,
	redactChatBody,
	redactPii,
} from "@/services/pii-redactor";

const VISA = "4111111111111111";
const INVALID_CARD = "4111111111111112";

describe("pii redactor", () => {
	test("redacts email, SSN, phone, and secret prefixes", () => {
		const input = [
			"reach me at ada@example.com please",
			"ssn 123-45-6789",
			"call +1-415-555-2671",
			"key sk-abcdefghijklmnopqrstuv",
			"pat ghp_abcdefghijklmnopqrstuvwx",
			"aws AKIAIOSFODNN7EXAMPLE",
			"Authorization Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
		].join("\n");
		const result = redactPii(input);
		expect(result.detected).toBe(true);
		expect(result.text).toContain(PII_PLACEHOLDERS.email);
		expect(result.text).toContain(PII_PLACEHOLDERS.ssn);
		expect(result.text).toContain(PII_PLACEHOLDERS.phone);
		expect(result.text).toContain(PII_PLACEHOLDERS.secret);
		expect(result.text.includes("ada@example.com")).toBe(false);
		expect(result.text.includes("123-45-6789")).toBe(false);
		expect(result.text.includes("sk-abcdefghijklmnopqrstuv")).toBe(false);
		expect(result.text.includes("ghp_abcdefghijklmnopqrstuvwx")).toBe(false);
		expect(result.text.includes("AKIAIOSFODNN7EXAMPLE")).toBe(false);
		expect(result.text.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9")).toBe(false);
	});

	test("Luhn-valid cards redact and invalid cards stay", () => {
		expect(luhnValid(VISA)).toBe(true);
		expect(luhnValid(INVALID_CARD)).toBe(false);
		const valid = redactPii(`card ${VISA} end`);
		expect(valid.detected).toBe(true);
		expect(valid.text).toBe(`card ${PII_PLACEHOLDERS.card} end`);
		const invalid = redactPii(`card ${INVALID_CARD} end`);
		expect(invalid.detected).toBe(false);
		expect(invalid.text).toContain(INVALID_CARD);
	});

	test("redactChatBody walks messages and leaves the original object untouched", () => {
		const body = {
			model: "gpt-test",
			messages: [{ role: "user", content: `ping ada@example.com ${VISA}` }],
		};
		const result = redactChatBody(body);
		expect(result.detected).toBe(true);
		expect(result.kinds.sort()).toEqual(["card", "email"]);
		expect((result.body.messages as Array<{ content: string }>)[0]?.content).toBe(
			`ping ${PII_PLACEHOLDERS.email} ${PII_PLACEHOLDERS.card}`,
		);
		expect((body.messages[0] as { content: string }).content).toContain("ada@example.com");
	});

	test("extractPromptText and extractResponseSummary flatten content", () => {
		expect(
			extractPromptText({
				messages: [
					{ role: "user", content: "hello" },
					{ role: "user", content: [{ type: "text", text: "world" }] },
				],
			}),
		).toBe("hello\nworld");
		expect(
			extractResponseSummary({
				choices: [{ message: { role: "assistant", content: "ok there" } }],
			}),
		).toBe("ok there");
	});
});
