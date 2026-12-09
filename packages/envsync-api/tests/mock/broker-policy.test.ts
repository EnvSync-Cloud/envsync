import { describe, expect, test } from "bun:test";

import { sealBrokerSecret, openBrokerSecret } from "@/services/broker/crypto";
import {
	accessReason,
	addUsd,
	buildUpstreamUrl,
	costUnits,
	credentialHeaders,
	groupCallSessions,
	modelAllowed,
	readModelUsage,
	scrubSecret,
	stepUpFresh,
	unitsToUsd,
} from "@/services/broker/policy";

describe("broker policy", () => {
	test("appends a path under the provider base and refuses host escape", () => {
		const built = buildUpstreamUrl("https://api.openai.com/v1", "/chat/completions");
		expect(built.ok).toBe(true);
		if (built.ok) expect(built.url.toString()).toBe("https://api.openai.com/v1/chat/completions");

		expect(buildUpstreamUrl("https://api.openai.com/v1", "https://evil.example").ok).toBe(false);
		expect(buildUpstreamUrl("https://api.openai.com/v1", "/../../etc/passwd").ok).toBe(false);
		expect(buildUpstreamUrl("https://user:pass@api.openai.com/v1", "/chat/completions").ok).toBe(false);
	});

	test("prices tokens in ten-thousandths of a dollar", () => {
		expect(unitsToUsd(costUnits(1000, 0, "5.0000", "15.0000"))).toBe("0.0050");
		expect(unitsToUsd(costUnits(14279, 2810, "3.0000", "15.0000"))).toBe("0.0850");
		expect(addUsd(["0.0638", "0.0252"])).toBe("0.0890");
	});

	test("attaches a bearer credential and scrubs it from text", () => {
		expect(credentialHeaders({
			authType: "bearer",
			headerName: null,
			headerPrefix: null,
			secret: "sk-live",
		})).toEqual({ authorization: "Bearer sk-live" });
		expect(scrubSecret("key sk-live leaked", "sk-live")).toBe("key ******** leaked");
	});

	test("step-up, models, and session grouping", () => {
		const now = new Date("2026-12-10T12:00:00.000Z");
		expect(stepUpFresh(false, null, now)).toBe(true);
		expect(stepUpFresh(true, null, now)).toBe(false);
		expect(stepUpFresh(true, new Date("2026-12-10T12:05:00.000Z"), now)).toBe(true);
		expect(modelAllowed("", "gpt-4")).toBe(true);
		expect(modelAllowed("gpt-4,claude", "claude")).toBe(true);
		expect(modelAllowed("gpt-4", "claude")).toBe(false);
		expect(accessReason({
			decision: "allowed",
			authGroup: "Engineering",
			providerName: "OpenAI",
		})).toBe("Engineering → OpenAI");

		const sessions = groupCallSessions([
			{
				id: "a",
				session_id: "s1",
				created_at: "2026-10-08T04:09:00.000Z",
				actor_label: "Dana Developer",
				auth_group: "Developers",
				provider_name: "OpenAI Production",
				model: "gpt-4.1",
				tokens_in: 10,
				tokens_out: 2,
				cost_usd: "0.0100",
				decision: "allowed",
				reason: "Developers → OpenAI Production",
				status_code: 200,
				method: "POST",
				path: "/chat/completions",
				duration_ms: 10,
				kind: "ai",
			},
			{
				id: "b",
				session_id: "s1",
				created_at: "2026-10-08T04:55:00.000Z",
				actor_label: "Dana Developer",
				auth_group: "Developers",
				provider_name: "LiteLLM Gateway",
				model: "claude",
				tokens_in: 5,
				tokens_out: 1,
				cost_usd: "0.0200",
				decision: "allowed",
				reason: "Developers → LiteLLM Gateway",
				status_code: 200,
				method: "POST",
				path: "/chat/completions",
				duration_ms: 12,
				kind: "ai",
			},
		]);
		expect(sessions).toHaveLength(1);
		expect(sessions[0]?.requests).toBe(2);
		expect(sessions[0]?.model_count).toBe(2);
		expect(sessions[0]?.provider_name).toBe("OpenAI Production +1");
		expect(sessions[0]?.tokens_in).toBe(15);
		expect(sessions[0]?.cost_usd).toBe("0.0300");
		expect(sessions[0]?.reason).toBe("Developers → LiteLLM Gateway");
	});

	test("reads OpenAI and Anthropic usage objects", () => {
		expect(readModelUsage({
			model: "gpt-4.1",
			usage: { prompt_tokens: 3, completion_tokens: 4 },
		})).toEqual({ model: "gpt-4.1", tokensIn: 3, tokensOut: 4 });
		expect(readModelUsage({
			usage: { input_tokens: 8, output_tokens: 1 },
		})).toEqual({ model: "", tokensIn: 8, tokensOut: 1 });
	});

	test("seals a credential so the stored form is not the plaintext", () => {
		const key = Buffer.alloc(32, 9);
		const sealed = sealBrokerSecret("sk-live-value", key);
		expect(sealed.startsWith("evb1:")).toBe(true);
		expect(sealed.includes("sk-live-value")).toBe(false);
		expect(openBrokerSecret(sealed, key)).toBe("sk-live-value");
		expect(() => openBrokerSecret(sealed, Buffer.alloc(32, 1))).toThrow();
	});
});
