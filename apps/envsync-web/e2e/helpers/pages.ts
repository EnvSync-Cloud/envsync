import { uiPaths } from "./paths";

type Listed = [path: string, title: string];

/** Every page and the title it shows. */
export const corePages = (projectId: string): Listed[] => [
	[uiPaths.projects, "Projects"],
	[uiPaths.variables(projectId), "Variables"],
	[uiPaths.secrets(projectId), "Secrets"],
	[uiPaths.environments(projectId), "Environments"],
	[uiPaths.projectAccess(projectId), "Access"],
	[uiPaths.approvals(projectId), "Approvals"],
	[uiPaths.recovery(projectId), "Recovery"],
	[uiPaths.projectSettings(projectId), "Settings"],
	[uiPaths.requests, "Change Requests"],
	[uiPaths.activity, "Activity"],
	["/agents", "Agent Access"],
	["/mcp", "MCP Agents"],
	["/threads", "Threads"],
	["/ai-providers", "AI Providers"],
	[uiPaths.account, "Account"],
	[uiPaths.organization, "Organization"],
	[uiPaths.users, "Users"],
	[uiPaths.teams, "Teams"],
	[uiPaths.roles, "Roles"],
	["/settings/features", "Features"],
	["/settings/command-line", "Command Line"],
	[uiPaths.apiKeys, "API Keys"],
	[uiPaths.webhooks, "Webhooks"],
	[uiPaths.certificates, "Certificates"],
	[uiPaths.gpgKeys, "GPG Keys"],
];

export const enterprisePages = (projectId: string): Listed[] => [
	[uiPaths.projectIntegrations(projectId), "Integrations"],
	[`/projects/${projectId}/rotation`, "Rotation"],
	[`/projects/${projectId}/temporary-passwords`, "Temporary Passwords"],
	["/settings/plan", "Plan and License"],
	["/settings/single-sign-on", "Single Sign-On"],
	["/settings/keyless-sign-in", "Keyless Sign-In"],
	["/settings/key-management", "Key Management"],
	["/settings/password-rules", "Password Rules"],
	["/settings/allowed-hosts", "Allowed Hosts"],
	["/settings/integrations", "Integrations"],
	["/settings/sync-history", "Sync History"],
	["/settings/rotation", "Rotation"],
	["/settings/organization-secrets", "Organization Secrets"],
	["/settings/automatic-certificates", "Automatic Certificates"],
	["/settings/log-forwarding", "Log Forwarding"],
];
