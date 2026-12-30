/** Centralized cache key patterns and TTL constants for EnvSync */

export const CacheTTL = {
	SHORT: 300, // 5 min — users, api keys, apps, env types, teams, webhooks
	LONG: 600, // 10 min — orgs, roles (change less frequently)
	SAML_AUTHN: 600, // 10 min — pending SP-initiated AuthnRequest
} as const;

export const CacheKeys = {
	// User
	user: (id: string) => `es:user:${id}`,
	userByIdp: (authServiceId: string) => `es:user:idp:${authServiceId}`,
	usersByOrg: (orgId: string) => `es:org:${orgId}:users`,

	// API Key (hash of the secret — never the raw credential)
	apiKeyByHash: (hash: string) => `es:apikey:hash:${hash}`,
	apiKeysByOrg: (orgId: string) => `es:org:${orgId}:apikeys`,
	apiKeysByUser: (userId: string) => `es:user:${userId}:apikeys`,

	// Org
	org: (id: string) => `es:org:${id}`,

	// Role
	role: (id: string) => `es:role:${id}`,
	rolesByOrg: (orgId: string) => `es:org:${orgId}:roles`,

	// App
	app: (id: string) => `es:app:${id}`,
	appsByOrg: (orgId: string) => `es:org:${orgId}:apps`,

	// EnvType
	envType: (id: string) => `es:envtype:${id}`,
	envTypesByOrg: (orgId: string) => `es:org:${orgId}:envtypes`,

	// Team
	team: (id: string) => `es:team:${id}`,
	teamsByOrg: (orgId: string) => `es:org:${orgId}:teams`,
	teamMembers: (teamId: string) => `es:team:${teamId}:members`,

	// Webhook
	webhook: (id: string) => `es:webhook:${id}`,
	webhooksByOrg: (orgId: string) => `es:org:${orgId}:webhooks`,

	// GPG Key
	gpgKey: (id: string) => `es:gpgkey:${id}`,
	gpgKeysByOrg: (orgId: string) => `es:org:${orgId}:gpgkeys`,

	// Certificate
	certsByOrg: (orgId: string) => `es:org:${orgId}:certs`,
	// Positive existence only (no PEM). Scoped by org and user so memberships cannot leak.
	systemMemberCertProvisioned: (orgId: string, userId: string) =>
		`es:org:${orgId}:user:${userId}:system_member_cert`,

	// Service Token
	serviceTokenByHash: (hash: string) => `es:servicetoken:hash:${hash}`,
	serviceTokensByOrg: (orgId: string) => `es:org:${orgId}:servicetokens`,

	// OIDC Providers
	oidcProvidersByOrg: (orgId: string) => `es:org:${orgId}:oidc_providers`,

	// SAML Providers
	samlProvidersByOrg: (orgId: string) => `es:org:${orgId}:saml_providers`,
	samlAuthn: (requestId: string) => `es:saml:authn:${requestId}`,

	// Hosted org feature grant overlay
	orgFeatureGrant: (orgId: string) => `es:org:${orgId}:feature_grant`,

	// Glob patterns for cascade invalidation
	allForUser: (userId: string) => `es:user:${userId}*`,
	allForOrg: (orgId: string) => `es:org:${orgId}:*`,
} as const;
