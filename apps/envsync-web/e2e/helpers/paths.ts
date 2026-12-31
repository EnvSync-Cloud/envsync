/** Addresses in the dashboard. */
export const uiPaths = {
	projects: "/projects",
	project: (id: string) => `/projects/${id}`,
	variables: (id: string, env?: string) => withEnv(`/projects/${id}/variables`, env),
	secrets: (id: string, env?: string) => withEnv(`/projects/${id}/secrets`, env),
	environments: (id: string) => `/projects/${id}/environments`,
	projectAccess: (id: string) => `/projects/${id}/access`,
	recovery: (id: string) => `/projects/${id}/recovery`,
	approvals: (id: string) => `/projects/${id}/approvals`,
	projectSettings: (id: string) => `/projects/${id}/settings`,
	projectIntegrations: (id: string) => `/projects/${id}/integrations`,
	requests: "/requests",
	activity: "/activity",
	users: "/settings/users",
	teams: "/settings/teams",
	roles: "/settings/roles",
	organization: "/settings/organization",
	account: "/settings/account",
	apiKeys: "/settings/api-keys",
	webhooks: "/settings/webhooks",
	certificates: "/settings/certificates",
	gpgKeys: "/settings/gpg-keys",
} as const;

function withEnv(path: string, env?: string) {
	return env ? `${path}?env=${encodeURIComponent(env)}` : path;
}
