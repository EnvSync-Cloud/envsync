import { describe, expect, test } from "bun:test";

import {
	forbiddenPlaintextToolResponse,
	hasForbiddenPlaintextValue,
	MCP_SECRET_VALUE_FORBIDDEN_CODE,
	MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
} from "@/services/mcp/mcp-secret-guardrail";

describe("mcp secret value guardrail", () => {
	test("detects a value field on the tool args or any change item", () => {
		expect(hasForbiddenPlaintextValue({})).toBe(false);
		expect(hasForbiddenPlaintextValue({ key: "TOKEN" })).toBe(false);
		expect(hasForbiddenPlaintextValue({ key: "TOKEN", value: "secret" })).toBe(true);
		expect(hasForbiddenPlaintextValue({ key: "TOKEN", value: "" })).toBe(true);
		expect(hasForbiddenPlaintextValue({ changes: [{ kind: "secret", op: "delete", key: "OLD" }] })).toBe(false);
		expect(hasForbiddenPlaintextValue({
			changes: [{ kind: "secret", op: "create", key: "TOKEN", value: "secret" }],
		})).toBe(true);
		expect(hasForbiddenPlaintextValue({
			changes: [{ kind: "variable", op: "create", key: "APP_URL", value: "" }],
		})).toBe(true);
		expect(hasForbiddenPlaintextValue({ changes: "not-an-array" as unknown as unknown[] })).toBe(false);
	});

	test("returns HTTP 422 with the CLI push message", () => {
		expect(forbiddenPlaintextToolResponse()).toEqual({
			status: 422,
			body: {
				error: MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
				code: MCP_SECRET_VALUE_FORBIDDEN_CODE,
			},
		});
		expect(MCP_SECRET_VALUE_FORBIDDEN_MESSAGE).toBe(
			"Values cannot be sent through MCP. Add secrets on the project's Secrets page in the dashboard. For variables, run: envsync push",
		);
		expect(MCP_SECRET_VALUE_FORBIDDEN_CODE).toBe("MCP_SECRET_VALUE_FORBIDDEN");
	});
});
