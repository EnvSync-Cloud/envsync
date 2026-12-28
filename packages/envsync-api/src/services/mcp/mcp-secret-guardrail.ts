export const MCP_SECRET_VALUE_FORBIDDEN_CODE = "MCP_SECRET_VALUE_FORBIDDEN";
export const MCP_SECRET_VALUE_FORBIDDEN_MESSAGE =
	"Secret values cannot be sent through MCP. Run: envsync push";

export function forbiddenPlaintextToolResponse(): {
	status: 422;
	body: { error: string; code: string };
} {
	return {
		status: 422,
		body: {
			error: MCP_SECRET_VALUE_FORBIDDEN_MESSAGE,
			code: MCP_SECRET_VALUE_FORBIDDEN_CODE,
		},
	};
}

function valueFieldPresent(input: unknown): boolean {
	return Boolean(input) && typeof input === "object" && !Array.isArray(input)
		&& Object.prototype.hasOwnProperty.call(input, "value");
}

/** True when a write tool was given a plaintext secret or variable value. */
export function hasForbiddenPlaintextValue(args: Record<string, unknown>): boolean {
	if (valueFieldPresent(args)) return true;
	if (!Array.isArray(args.changes)) return false;
	return args.changes.some(valueFieldPresent);
}
