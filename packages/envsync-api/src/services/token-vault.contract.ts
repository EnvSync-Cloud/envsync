/** Masked stub returned at the token vault response boundary. */
export const TOKEN_VAULT_STUB = "********";

export const TOKEN_VAULT_RESOURCE_URI = "envsync://token-vault/piped-exec";

export const TOKEN_VAULT_SCOPE_ID = "token-vault";

/**
 * Process gate. Unset, blank, and any value other than on/true/1 stay off.
 * This is read from the process environment so the device-model branch can keep env.ts.
 */
export function tokenVaultProcessEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return processFlagOn(env.TOKEN_VAULT);
}

/**
 * Second process gate for caller-supplied execution on the API host.
 * Unset, blank, and any value other than on/true/1 stay off.
 * TOKEN_VAULT alone does not open this gate.
 */
export function tokenVaultExecEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
	return processFlagOn(env.TOKEN_VAULT_EXEC);
}

function processFlagOn(value: string | undefined): boolean {
	const raw = value?.trim().toLowerCase() ?? "";
	return raw === "on" || raw === "true" || raw === "1";
}

export const TOKEN_VAULT_OAUTH_SCOPE = "token_vault";

/** Shown when an MCP token may call the server but was not granted Token Vault. */
export const TOKEN_VAULT_SCOPE_DENIED_MESSAGE =
	'Token Vault access was not granted. Log in again and tick "Token Vault access".';

export type TokenVaultScopeGrant = {
	/** null means the token carried no scope claim. An empty array is an explicit empty list. */
	scopes: string[] | null;
	consentSelected: boolean;
};

/**
 * Session lockout flag. Unset stays off, same on/true/1 values as TOKEN_VAULT.
 * Off: a missing scope claim, and an explicit scope list without the consent marker, still reach the tools.
 * On: every session needs token_vault.
 * A token from the consent screen sets consentSelected even when token_vault was left unchecked, so those tools stay hidden while this flag is off.
 * The main MCP server does not use this helper. It allows Token Vault tools only when the verified scope claim includes token_vault.
 * Opaque mcp_agent_token values are not Atrium access tokens and do not gain Token Vault tools.
 */
export function tokenVaultRequireScope(env: NodeJS.ProcessEnv = process.env): boolean {
	const raw = env.TOKEN_VAULT_REQUIRE_SCOPE?.trim().toLowerCase() ?? "";
	return raw === "on" || raw === "true" || raw === "1";
}

export function tokenVaultScopeAllowsTools(grant: TokenVaultScopeGrant, env: NodeJS.ProcessEnv = process.env): boolean {
	if (grant.scopes?.includes(TOKEN_VAULT_OAUTH_SCOPE)) return true;
	if (tokenVaultRequireScope(env)) return false;
	if (grant.scopes == null) return true;
	return !grant.consentSelected;
}

export const TOKEN_VAULT_RESOURCE_TEXT = `EnvSync Token Vault piped execution

token_vault_exec runs the child process on the EnvSync API host. It does not run on the operator laptop.

The model supplies only an opaque reference id. Pass a reference, not a value.
EnvSync resolves the reference and injects the value into the child process at execution.

The child environment is PATH plus one named variable, or the value on standard input when stdin is requested.
The process is sent SIGKILL after 4000 milliseconds.

The value is not placed in model context and is not returned by the tool.

To run a command on the operator laptop with injected secrets from an access tree, use:
  envsync broker --access <NAME> run -- <command>

Forbidden:
- Do not echo resolved values.
- Do not capture resolved values into variables, files, or logs.
- Do not display resolved values.

Values are pass-through only. The executed command may use the injected value.
The value must not be copied, printed, or written anywhere the model or a log can see.

Responses contain a reference id or a masked stub only.
`;

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function isTokenVaultEnvName(name: string): boolean {
	return ENV_NAME.test(name);
}

export function scrubSecrets(input: string, secrets: readonly string[]): string {
	let out = input;
	for (const secret of secrets) {
		if (!secret) continue;
		out = out.split(secret).join(TOKEN_VAULT_STUB);
	}
	return out;
}

export function scrubUnknown(value: unknown, secrets: readonly string[]): unknown {
	if (typeof value === "string") return scrubSecrets(value, secrets);
	if (typeof value === "number" || typeof value === "boolean" || value === null || value === undefined) {
		return value;
	}
	if (Array.isArray(value)) return value.map(item => scrubUnknown(item, secrets));
	if (typeof value === "object") {
		const out: Record<string, unknown> = {};
		for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
			if (key === "value" || key === "secret" || key === "plaintext" || key === "resolved") {
				out[key] = TOKEN_VAULT_STUB;
				continue;
			}
			out[key] = scrubUnknown(nested, secrets);
		}
		return out;
	}
	return value;
}

export function containsSecret(value: unknown, secrets: readonly string[]): boolean {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return secrets.some(secret => secret.length > 0 && text.includes(secret));
}
