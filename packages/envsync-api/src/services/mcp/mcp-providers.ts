import { config } from "@/utils/env";

export const MCP_PROVIDER_CREDENTIAL_FORBIDDEN_CODE = "MCP_PROVIDER_CREDENTIAL_FORBIDDEN";
export const MCP_PROVIDER_CREDENTIAL_FORBIDDEN_MESSAGE =
	"Provider credentials cannot be sent through MCP. Open the dashboard Integrations page.";
export const PROVIDER_SETUP_PATH = "/organisation/integrations";

export type McpProviderSummary = { id: string; name: string };

const CREDENTIAL_KEYS = new Set([
	"token",
	"access_token",
	"refresh_token",
	"secret",
	"value",
	"password",
	"api_key",
	"apikey",
	"credential",
	"credentials",
	"auth_config",
	"client_secret",
	"auth",
]);

type ProviderCatalog = {
	EnterpriseProviderService: {
		listProviders: () => Array<{ id: string; name: string }>;
	};
};

let cached: McpProviderSummary[] | undefined;

function credentialKey(key: string) {
	return CREDENTIAL_KEYS.has(key.toLowerCase());
}

/** True when the agent tried to pass a provider token or credential through MCP. */
export function hasForbiddenProviderCredential(args: Record<string, unknown>): boolean {
	for (const [key, value] of Object.entries(args)) {
		if (credentialKey(key)) return true;
		if (value && typeof value === "object" && !Array.isArray(value)) {
			if (Object.keys(value as Record<string, unknown>).some(credentialKey)) return true;
		}
	}
	return false;
}

export function forbiddenProviderCredentialResponse(): {
	status: 422;
	body: { error: string; code: string };
} {
	return {
		status: 422,
		body: {
			error: MCP_PROVIDER_CREDENTIAL_FORBIDDEN_MESSAGE,
			code: MCP_PROVIDER_CREDENTIAL_FORBIDDEN_CODE,
		},
	};
}

export function providerSetupUrl(dashboardUrl = config.DASHBOARD_URL): string {
	const origin = (dashboardUrl || "https://app.envsync.cloud").replace(/\/$/, "");
	return `${origin}${PROVIDER_SETUP_PATH}`;
}

async function loadRuntimeProviders(): Promise<McpProviderSummary[]> {
	try {
		const { EnterpriseProviderService } = (await import(
			"../../../../envsync-enterprise/src/services/enterprise-provider.service.ts"
		)) as ProviderCatalog;
		return EnterpriseProviderService.listProviders().map(provider => ({
			id: provider.id,
			name: provider.name,
		}));
	} catch {
		try {
			const { EnterpriseProviderService } = (await import(
				"envsync-enterprise/services/enterprise-provider.service.ts"
			)) as ProviderCatalog;
			return EnterpriseProviderService.listProviders().map(provider => ({
				id: provider.id,
				name: provider.name,
			}));
		} catch {
			return [];
		}
	}
}

/** Runtime catalog from envsync-enterprise. Empty when that package is not in the image. */
export async function listSyncProviders(): Promise<McpProviderSummary[]> {
	if (!cached) cached = await loadRuntimeProviders();
	return cached;
}

export async function listProvidersResult() {
	return {
		skip_default: true as const,
		setup_url: providerSetupUrl(),
		credentials: "never" as const,
		providers: await listSyncProviders(),
	};
}
