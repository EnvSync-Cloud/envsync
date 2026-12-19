import infoLogs, { LogTypes } from "@/libs/logger";

/**
 * Shared redaction principle for MCP tool results.
 * Responses carry a stable reference or a masked stub. Raw secret values stay in the store.
 */
export const MCP_SECRET_STUB = "********";
export const AGENT_CHECK_ACCESS_PENDING = "authentication successful, approval required";
export const AGENT_ACCESS_QUEUE_PATH = "/org/agent-access";

const PIPELINE_KEYS = new Set([
	"submitter",
	"submitted_by",
	"submitter_name",
	"timestamp",
	"approved_at",
	"created_at",
	"updated_at",
	"requested_by",
	"pipeline",
	"user_name",
	"approved_by",
]);

const callLogs: string[] = [];

export function clearMcpCallLogs() {
	callLogs.length = 0;
}

export function readMcpCallLogs() {
	return [...callLogs];
}

export function pendingCheckAccessText() {
	return `${AGENT_CHECK_ACCESS_PENDING}\nAgent access approval queue: ${AGENT_ACCESS_QUEUE_PATH}`;
}

export function containsPipelineMetadata(value: unknown): boolean {
	if (Array.isArray(value)) return value.some(item => containsPipelineMetadata(item));
	if (!value || typeof value !== "object") return false;
	for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
		if (PIPELINE_KEYS.has(key.toLowerCase())) return true;
		if (containsPipelineMetadata(child)) return true;
	}
	return false;
}

export function secretReference(row: {
	org_id: string;
	app_id: string;
	env_type_id: string;
	key: string;
}) {
	return `secret://${row.org_id}/${row.app_id}/${row.env_type_id}/${encodeURIComponent(row.key)}`;
}

export function maskedSecret(row: {
	org_id: string;
	app_id: string;
	env_type_id: string;
	key: string;
}) {
	return {
		reference: secretReference(row),
		stub: MCP_SECRET_STUB,
		key: row.key,
	};
}

function scrub(text: string, secrets: readonly string[]) {
	let next = text;
	for (const secret of secrets) {
		if (secret.length < 8 || !next.includes(secret)) continue;
		next = next.split(secret).join(MCP_SECRET_STUB);
	}
	return next;
}

export type McpTextContent = { type: "text"; text: string };

/** tools/call success. `content` is required. `structuredContent` repeats a JSON object payload. */
export type McpToolCallResult = {
	content: McpTextContent[];
	structuredContent?: Record<string, unknown>;
	isError?: boolean;
};

function isToolCallResult(value: unknown): value is McpToolCallResult {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const content = (value as { content?: unknown }).content;
	if (!Array.isArray(content) || content.length === 0) return false;
	return content.every(
		block =>
			!!block &&
			typeof block === "object" &&
			(block as { type?: unknown }).type === "text" &&
			typeof (block as { text?: unknown }).text === "string",
	);
}

/**
 * Last step before an MCP tool result or its log line leaves the process.
 * A payload that is already a content result is left in that shape.
 * Every other payload is returned as a text content block plus structuredContent.
 */
export function publishMcpResult(result: unknown, secrets: readonly string[] = []): McpToolCallResult {
	const scrubbed = scrub(JSON.stringify(result), secrets);
	callLogs.push(scrubbed);
	infoLogs(scrubbed, LogTypes.LOGS, "McpTool");
	const parsed = JSON.parse(scrubbed) as unknown;
	if (isToolCallResult(parsed)) return parsed;
	const structuredContent =
		parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: { value: parsed };
	return {
		content: [{ type: "text", text: JSON.stringify(structuredContent) }],
		structuredContent,
		isError: false,
	};
}
