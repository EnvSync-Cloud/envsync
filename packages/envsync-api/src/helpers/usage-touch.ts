import infoLogs, { LogTypes } from "@/libs/logger";

/** At most one last_used_at write per credential per minute in this process. */
export const USAGE_TOUCH_INTERVAL_MS = 60_000;

const MAX_TRACKED = 50_000;

export type UsageScope = "api_key" | "service_token" | "session_device";

const lastWriteAt = new Map<string, number>();

function usageKey(scope: UsageScope, id: string): string {
	return `${scope}:${id}`;
}

function remember(key: string, now: number): void {
	if (lastWriteAt.has(key)) lastWriteAt.delete(key);
	lastWriteAt.set(key, now);
	while (lastWriteAt.size > MAX_TRACKED) {
		const oldest = lastWriteAt.keys().next().value;
		if (oldest === undefined) break;
		lastWriteAt.delete(oldest);
	}
}

/** True when no usage write for this id has been claimed inside the interval. */
export function usageWriteDue(scope: UsageScope, id: string, now = Date.now()): boolean {
	const previous = lastWriteAt.get(usageKey(scope, id));
	return previous === undefined || now - previous >= USAGE_TOUCH_INTERVAL_MS;
}

/**
 * Claim the next usage write. This map stores only timestamps.
 * It does not store is_active, revocation, or approval, and it must not be consulted for those decisions.
 */
export function claimUsageWrite(scope: UsageScope, id: string, now = Date.now()): boolean {
	const key = usageKey(scope, id);
	if (!usageWriteDue(scope, id, now)) return false;
	remember(key, now);
	return true;
}

export function forgetUsageWrite(scope: UsageScope, id: string): void {
	lastWriteAt.delete(usageKey(scope, id));
}

export function resetUsageWritesForTests(): void {
	lastWriteAt.clear();
}

/** Fire the timestamp write without holding the request on Postgres. */
export function scheduleUsageWrite(
	scope: UsageScope,
	id: string,
	write: () => Promise<void>,
	now = Date.now(),
): boolean {
	if (!claimUsageWrite(scope, id, now)) return false;
	void write().catch(error => {
		forgetUsageWrite(scope, id);
		const message = error instanceof Error ? error.message : String(error);
		infoLogs(`Usage timestamp write failed for ${scope}: ${message}`, LogTypes.ERROR, "USAGE:TOUCH");
	});
	return true;
}
