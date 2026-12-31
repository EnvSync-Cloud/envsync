import infoLogs, { LogTypes } from "@/libs/logger";
import { usageTouchFailures } from "@/libs/telemetry/metrics";

/** At most one last_used_at write per credential per minute in this process. */
export const USAGE_TOUCH_INTERVAL_MS = 60_000;

const MAX_TRACKED = 50_000;

export type UsageScope = "api_key" | "service_token" | "session_device";

const lastWriteAt = new Map<string, number>();
const pendingUsageWrites = new Set<Promise<void>>();
const failureCounts: Record<UsageScope, number> = {
	api_key: 0,
	service_token: 0,
	session_device: 0,
};

const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const HEX_TEXT = /\b[0-9a-f]{32,}\b/gi;

function scrubDiagnostic(message: string): string {
	return message.replace(UUID_TEXT, "[id]").replace(HEX_TEXT, "[hash]");
}

function recordUsageWriteFailure(scope: UsageScope, error: unknown): void {
	failureCounts[scope] += 1;
	usageTouchFailures.add(1, { scope });
	const name = error instanceof Error ? error.name : "Error";
	const message = error instanceof Error ? error.message : String(error);
	infoLogs(
		`Usage timestamp write failed scope=${scope} error=${name}: ${scrubDiagnostic(message)}`,
		LogTypes.ERROR,
		"USAGE:TOUCH",
	);
}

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

export function usageWriteFailureCount(scope?: UsageScope): number {
	if (scope) return failureCounts[scope];
	return failureCounts.api_key + failureCounts.service_token + failureCounts.session_device;
}

export function resetUsageWritesForTests(): void {
	lastWriteAt.clear();
	failureCounts.api_key = 0;
	failureCounts.service_token = 0;
	failureCounts.session_device = 0;
}

/** Wait for timestamp writes started in this process. Tests use this to observe failures. */
export function flushUsageWritesForTests(): Promise<void> {
	return Promise.allSettled([...pendingUsageWrites]).then(() => undefined);
}

/** Fire the timestamp write without holding the request on Postgres. */
export function scheduleUsageWrite(
	scope: UsageScope,
	id: string,
	write: () => Promise<void>,
	now = Date.now(),
): boolean {
	if (!claimUsageWrite(scope, id, now)) return false;
	let started: Promise<void>;
	try {
		started = write();
	} catch (error) {
		started = Promise.reject(error);
	}
	const task = started.then(
		() => undefined,
		(error: unknown) => {
			forgetUsageWrite(scope, id);
			recordUsageWriteFailure(scope, error);
		},
	);
	const tracked = task.finally(() => {
		pendingUsageWrites.delete(tracked);
	});
	tracked.catch(() => undefined);
	pendingUsageWrites.add(tracked);
	return true;
}
