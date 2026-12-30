import type { PermissionCheck } from "./permission-cache";
import { permissionResultKey } from "./permission-cache";

/**
 * OpenFGA BatchCheck client surface used by FGAClient.
 * `@openfga/sdk` 0.8.1 exposes `batchCheck`. Servers that answer 404/405/501
 * for that route fall back to individual checks for the rest of the process.
 */
export type OpenFgaBatchCheckItem = {
	user: string;
	relation: string;
	object: string;
	correlationId: string;
};

export type OpenFgaBatchCheckResult = {
	allowed?: boolean;
	correlationId?: string;
	request?: { relation?: string; object?: string; correlationId?: string };
	error?: { message?: string } | Error;
};

export type OpenFgaCheckClient = {
	batchCheck?: (body: { checks: OpenFgaBatchCheckItem[] }) => Promise<{ result?: OpenFgaBatchCheckResult[] }>;
	check: (body: { user: string; relation: string; object: string }) => Promise<{ allowed?: boolean }>;
};

const NATIVE_BATCH_LIMIT = 50;

let nativeBatchSupported: boolean | null = null;

export function resetOpenFgaBatchSupportForTests(): void {
	nativeBatchSupported = null;
}

export function isOpenFgaBatchUnsupported(err: unknown): boolean {
	const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
	if (message.includes("store") && message.includes("not found")) return false;
	if (message.includes("is not a function") || message.includes("not implemented")) return true;

	const status = readStatus(err);
	return status === 404 || status === 405 || status === 501;
}

function readStatus(err: unknown): number | undefined {
	if (!err || typeof err !== "object") return undefined;
	const record = err as {
		status?: number;
		statusCode?: number;
		response?: { status?: number };
	};
	if (typeof record.status === "number") return record.status;
	if (typeof record.statusCode === "number") return record.statusCode;
	return record.response?.status;
}

function itemErrorMessage(error: { message?: string } | Error): string {
	if (error instanceof Error) return error.message;
	return error.message ?? "OpenFGA batchCheck item failed";
}

async function fallbackChecks(client: OpenFgaCheckClient, checks: PermissionCheck[]): Promise<Map<string, boolean>> {
	const pairs = await Promise.all(
		checks.map(async check => {
			const response = await client.check({
				user: check.user,
				relation: check.relation,
				object: check.object,
			});
			return [permissionResultKey(check), response.allowed ?? false] as const;
		}),
	);
	return new Map(pairs);
}

async function nativeBatch(client: OpenFgaCheckClient, checks: PermissionCheck[]): Promise<Map<string, boolean>> {
	if (!client.batchCheck) {
		throw new TypeError("batchCheck is not a function");
	}

	const results = new Map<string, boolean>();
	for (let offset = 0; offset < checks.length; offset += NATIVE_BATCH_LIMIT) {
		const chunk = checks.slice(offset, offset + NATIVE_BATCH_LIMIT);
		const tagged = chunk.map((check, index) => ({
			user: check.user,
			relation: check.relation,
			object: check.object,
			correlationId: `c${offset + index}`,
		}));
		const response = await client.batchCheck({ checks: tagged });
		const byCorrelation = new Map(tagged.map(item => [item.correlationId, item]));

		for (const item of response.result ?? []) {
			if (item.error) throw new Error(itemErrorMessage(item.error));
			const correlated = item.correlationId ? byCorrelation.get(item.correlationId) : undefined;
			const relation = item.request?.relation ?? correlated?.relation;
			const object = item.request?.object ?? correlated?.object;
			if (!relation || !object) {
				throw new Error("OpenFGA batchCheck result missing request");
			}
			results.set(`${relation}:${object}`, item.allowed ?? false);
		}
	}

	for (const check of checks) {
		const key = permissionResultKey(check);
		if (!results.has(key)) {
			throw new Error(`OpenFGA batchCheck missing result for ${key}`);
		}
	}

	return results;
}

export async function executeOpenFgaBatch(
	checks: PermissionCheck[],
	client: OpenFgaCheckClient,
): Promise<Map<string, boolean>> {
	if (checks.length === 0) return new Map();

	const useNative = nativeBatchSupported !== false && typeof client.batchCheck === "function";
	if (!useNative) return fallbackChecks(client, checks);

	try {
		const results = await nativeBatch(client, checks);
		nativeBatchSupported = true;
		return results;
	} catch (err) {
		if (!isOpenFgaBatchUnsupported(err)) throw err;
		nativeBatchSupported = false;
		return fallbackChecks(client, checks);
	}
}
