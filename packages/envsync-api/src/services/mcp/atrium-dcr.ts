import { secretsMatch } from "@/services/mcp/crypto";
import { config } from "@/utils/env";

/** The Atrium registrar may create DCR clients and nothing else. */
export const ATRIUM_AGENT_DCR_GRANTS = ["dcr:client.create"] as const;

export type RegistrarCredentials = { clientId: string; clientSecret: string };

export function atriumAgentDcrClientView() {
	return {
		client_id: config.ATRIUM_AGENT_DCR_CLIENT_ID,
		grants: [...ATRIUM_AGENT_DCR_GRANTS],
	};
}

export function atriumAgentDcrAllows(operation: string) {
	return (ATRIUM_AGENT_DCR_GRANTS as readonly string[]).includes(operation);
}

export function readBasicCredentials(authorization: string | undefined): RegistrarCredentials | null {
	if (!authorization?.startsWith("Basic ")) return null;
	let decoded = "";
	try {
		decoded = Buffer.from(authorization.slice("Basic ".length).trim(), "base64").toString("utf8");
	} catch {
		return null;
	}
	const splitAt = decoded.indexOf(":");
	if (splitAt <= 0) return null;
	return { clientId: decoded.slice(0, splitAt), clientSecret: decoded.slice(splitAt + 1) };
}

export function registrarMatches(creds: RegistrarCredentials | null) {
	if (!creds) return false;
	if (creds.clientId !== config.ATRIUM_AGENT_DCR_CLIENT_ID) return false;
	return secretsMatch(creds.clientSecret, config.ATRIUM_AGENT_DCR_CLIENT_SECRET);
}
