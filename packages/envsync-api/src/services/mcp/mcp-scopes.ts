/** OAuth scopes for the EnvSync MCP resource. `step_up` is the short-lived elevation. */
export const MCP_OAUTH_SCOPES = [
	"mcp:access.read",
	"mcp:guide.read",
	"mcp:projects.read",
	"mcp:projects.write",
	"mcp:projects.delete",
	"mcp:environments.read",
	"mcp:environments.write",
	"mcp:environments.delete",
	"mcp:secrets.read",
	"mcp:variables.read",
	"mcp:changes.write",
	"mcp:changes.read",
	"mcp:members.read",
	"mcp:audit.read",
	"mcp:agents.read",
	"step_up",
] as const;

export type McpOauthScope = (typeof MCP_OAUTH_SCOPES)[number];

export function tokenHasMcpScope(scopes: readonly string[]) {
	return scopes.some(scope => scope.startsWith("mcp:"));
}
