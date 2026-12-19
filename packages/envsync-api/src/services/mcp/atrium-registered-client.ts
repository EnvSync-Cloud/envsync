import infoLogs, { LogTypes } from "@/libs/logger";
import {
	atriumManagementConfigured,
	fetchAtriumManagementClient,
} from "@/helpers/atrium-management";

/**
 * Display name stored for an OAuth client in Atrium.
 *
 * Lookup is `GET {ATRIUM_INTERNAL_URL}/api/clients/{id}` with a management
 * token from `ATRIUM_MANAGEMENT_CLIENT_ID` and `ATRIUM_MANAGEMENT_CLIENT_SECRET`.
 * RFC 7591 `client_name` is preferred. Atrium's management JSON stores that
 * same value as `name`, which is used when `client_name` is absent.
 * Results are cached for five minutes, keyed by OAuth client id.
 * A timeout, HTTP error, or missing config returns `failed` and must not block
 * authentication or writes.
 */

export const ATRIUM_REGISTERED_NAME_TTL_MS = 5 * 60 * 1000;
const NAME_TTL_MS = ATRIUM_REGISTERED_NAME_TTL_MS;
const NAME_TIMEOUT_MS = 1_500;

export type AtriumRegisteredName =
	| { kind: "registered"; name: string }
	| { kind: "absent" }
	| { kind: "failed" };

type CacheEntry = { at: number; value: AtriumRegisteredName };

type NameHooks = {
	now: () => number;
	ttlMs: number;
	timeoutMs: number;
};

const defaultHooks = (): NameHooks => ({
	now: () => Date.now(),
	ttlMs: NAME_TTL_MS,
	timeoutMs: NAME_TIMEOUT_MS,
});

let hooks: NameHooks = defaultHooks();
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<AtriumRegisteredName>>();

export function resetAtriumRegisteredNameForTests() {
	hooks = defaultHooks();
	cache.clear();
	inflight.clear();
}

export function setAtriumRegisteredNameForTests(next: Partial<NameHooks>) {
	hooks = { ...hooks, ...next };
}

function readRegisteredName(body: unknown): string | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const record = body as Record<string, unknown>;
	const rfc = record.client_name;
	if (typeof rfc === "string" && rfc.trim()) return rfc;
	const managed = record.name;
	if (typeof managed === "string" && managed.trim()) return managed;
	return null;
}

async function fetchRegisteredName(clientId: string): Promise<AtriumRegisteredName> {
	const lookedUp = await fetchAtriumManagementClient(clientId, hooks.timeoutMs);
	if (!lookedUp.ok) {
		if (!lookedUp.missingConfig) {
			infoLogs("Atrium client name lookup failed", LogTypes.ERROR, "McpAtriumClient");
		}
		return { kind: "failed" };
	}
	if (lookedUp.status === 404) return { kind: "absent" };
	const name = readRegisteredName(lookedUp.body);
	if (!name) return { kind: "absent" };
	return { kind: "registered", name };
}

export async function lookupAtriumRegisteredClientName(clientId: string): Promise<AtriumRegisteredName> {
	const id = clientId.trim();
	if (!id || !atriumManagementConfigured()) return { kind: "failed" };

	const hit = cache.get(id);
	if (hit && hooks.now() - hit.at < hooks.ttlMs) return hit.value;

	const pending = inflight.get(id);
	if (pending) return pending;

	const request = fetchRegisteredName(id)
		.then(value => {
			cache.set(id, { at: hooks.now(), value });
			return value;
		})
		.catch(() => {
			const value: AtriumRegisteredName = { kind: "failed" };
			cache.set(id, { at: hooks.now(), value });
			return value;
		})
		.finally(() => {
			inflight.delete(id);
		});
	inflight.set(id, request);
	return request;
}
