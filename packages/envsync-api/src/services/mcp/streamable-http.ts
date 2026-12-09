/**
 * Streamable HTTP responses shared by the main MCP server and Token Vault MCP.
 *
 * GET and DELETE are not an SSE channel: callers answer 405 with Allow: POST.
 * A JSON-RPC notification, including notifications/initialized, is HTTP 202
 * with an empty body. initialize echoes a supported protocol version.
 * An unknown method is HTTP 200 with JSON-RPC -32601 so a client in auto
 * mode can fall back to initialize.
 */

export const MCP_PROTOCOL_VERSIONS = [
	"2024-11-05",
	"2025-03-26",
	"2025-06-18",
	"2025-11-25",
] as const;

/** Used when the client omits a version or asks for one this server does not speak. */
export const MCP_FALLBACK_PROTOCOL_VERSION = "2025-11-25";

export function negotiateMcpProtocolVersion(requested: unknown): string {
	if (
		typeof requested === "string" &&
		(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
	) {
		return requested;
	}
	return MCP_FALLBACK_PROTOCOL_VERSION;
}

export function protocolVersionFromParams(params: unknown): string {
	const requested =
		params && typeof params === "object" && !Array.isArray(params)
			? (params as Record<string, unknown>).protocolVersion
			: undefined;
	return negotiateMcpProtocolVersion(requested);
}

/**
 * JSON-RPC 2.0 notification: no id member.
 * notifications/* is also a notification when a client sends an id by mistake.
 */
export function isJsonRpcNotification(body: Record<string, unknown>): boolean {
	if (typeof body.method !== "string") return false;
	if (!("id" in body)) return true;
	return body.method.startsWith("notifications/");
}

export function mcpInitializeResult(id: unknown, params: unknown, serverName: string) {
	return {
		jsonrpc: "2.0" as const,
		id,
		result: {
			protocolVersion: protocolVersionFromParams(params),
			capabilities: { tools: {}, resources: {}, prompts: {} },
			serverInfo: { name: serverName, version: "1" },
		},
	};
}

export function jsonRpcResult(id: unknown, result: unknown) {
	return { jsonrpc: "2.0" as const, id, result };
}

export function jsonRpcMethodNotFound(id: unknown) {
	return {
		jsonrpc: "2.0" as const,
		id,
		error: { code: -32601, message: "Method not found" },
	};
}

/** No SSE stream. Official clients treat only 405 as "GET is unsupported". */
export function mcpTransportMethodNotAllowed(): Response {
	return new Response("Method Not Allowed", {
		status: 405,
		headers: {
			Allow: "POST",
			"content-type": "text/plain; charset=UTF-8",
		},
	});
}
