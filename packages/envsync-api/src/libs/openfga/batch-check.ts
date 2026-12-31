import infoLogs, { LogTypes } from "@/libs/logger";

import type { PermissionCheck } from "./permission-cache";
import { permissionResultKey } from "./permission-cache";

/**
 * OpenFGA BatchCheck client surface used by FGAClient.
 * `@openfga/sdk` exposes `batchCheck`. A 404/405/501 (or a client that does
 * not implement the method) falls back to individual checks until
 * `OPENFGA_BATCH_UNSUPPORTED_TTL_MS` elapses, then BatchCheck is tried again.
 * Transient 408/429/5xx responses (except 501) are not treated as unsupported.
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

/** How long a confirmed "route missing" response skips BatchCheck. */
export const OPENFGA_BATCH_UNSUPPORTED_TTL_MS = 5 * 60 * 1000;

let nativeBatchUnsupportedUntil = 0;
let now = (): number => Date.now();

export function resetOpenFgaBatchSupportForTests(): void {
	nativeBatchUnsupportedUntil = 0;
	now = () => Date.now();
}

export function setOpenFgaBatchClockForTests(clock: () => number): void {
	now = clock;
}

export function isOpenFgaBatchUnsupported(err: unknown): boolean {
	const message = (err instanceof Error ? err.message : String(err)).toLowerCase();
	if (message.includes("store") && message.includes("not found")) return false;

	const status = readStatus(err);
	if (status === 408 || status === 429 || (typeof status === "number" && status >= 500 && status !== 501)) {
		return false;
	}
	if (status === 404 || status === 405 || status === 501) return true;
	if (message.includes("is not a function") || message.includes("not implemented")) return true;
	return false;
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

async function settleChecks(client: OpenFgaCheckClient, checks: PermissionCheck[]): Promise<Map<string, boolean>> {
	if (checks.length === 0) return new Map();

	const settled = await Promise.all(checks.map(async check => {
		const key = permissionResultKey(check);
		try {
			const response = await client.check({
				user: check.user,
				relation: check.relation,
				object: check.object,
			});
			return { key, allowed: response.allowed ?? false, error: null as unknown };
		} catch (error) {
			return { key, allowed: false, error };
		}
	}));

	const failures = settled.filter(item => item.error != null);
	if (failures.length === settled.length) {
		const error = failures[0]?.error;
		throw error instanceof Error ? error : new Error("OpenFGA check failed");
	}

	for (const failure of failures) {
		const reason = failure.error instanceof Error ? failure.error.message : String(failure.error);
		infoLogs(`OpenFGA check failed closed key=${failure.key}: ${reason}`, LogTypes.ERROR, "OpenFGA");
	}

	return new Map(settled.map(item => [item.key, item.allowed]));
}

async function nativeBatch(client: OpenFgaCheckClient, checks: PermissionCheck[]): Promise<Map<string, boolean>> {
	if (!client.batchCheck) {
		throw new TypeError("batchCheck is not a function");
	}
	const batchCheck = client.batchCheck;

	const results = new Map<string, boolean>();
	const retry: PermissionCheck[] = [];
	for (let offset = 0; offset < checks.length; offset += NATIVE_BATCH_LIMIT) {
		const chunk = checks.slice(offset, offset + NATIVE_BATCH_LIMIT);
		const tagged = chunk.map((check, index) => ({
			user: check.user,
			relation: check.relation,
			object: check.object,
			correlationId: `c${offset + index}`,
		}));
		const response = await batchCheck({ checks: tagged });
		const byCorrelation = new Map(tagged.map(item => [item.correlationId, item]));
		const resolved = new Set<string>();

		for (const item of response.result ?? []) {
			const correlated = item.correlationId ? byCorrelation.get(item.correlationId) : undefined;
			const relation = item.request?.relation ?? correlated?.relation;
			const object = item.request?.object ?? correlated?.object;
			if (!relation || !object) continue;
			const key = `${relation}:${object}`;
			if (resolved.has(key)) continue;
			resolved.add(key);
			if (item.error) continue;
			results.set(key, item.allowed ?? false);
		}

		for (const check of chunk) {
			if (!results.has(permissionResultKey(check))) retry.push(check);
		}
	}

	if (retry.length > 0) {
		try {
			const recovered = await settleChecks(client, retry);
			for (const [key, allowed] of recovered) results.set(key, allowed);
		} catch (error) {
			// The batch response itself succeeded. A retry that fails for every
			// remaining item denies those items and leaves the siblings intact.
			const reason = error instanceof Error ? error.message : String(error);
			for (const check of retry) {
				const key = permissionResultKey(check);
				results.set(key, false);
				infoLogs(`OpenFGA check failed closed key=${key}: ${reason}`, LogTypes.ERROR, "OpenFGA");
			}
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

	const useNative = now() >= nativeBatchUnsupportedUntil && typeof client.batchCheck === "function";
	if (!useNative) return settleChecks(client, checks);

	try {
		const results = await nativeBatch(client, checks);
		nativeBatchUnsupportedUntil = 0;
		return results;
	} catch (err) {
		if (!isOpenFgaBatchUnsupported(err)) throw err;
		nativeBatchUnsupportedUntil = now() + OPENFGA_BATCH_UNSUPPORTED_TTL_MS;
		return settleChecks(client, checks);
	}
}
