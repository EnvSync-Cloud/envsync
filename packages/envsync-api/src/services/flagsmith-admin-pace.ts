export type FlagsmithAdminPaceOptions = {
	delayMs?: number;
	sleep?: (ms: number) => Promise<void>;
};

function defaultSleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Gap between Flagsmith admin HTTP calls for `--delay-ms` / `--rps`.
 * The first call does not wait. Failed calls still consume a slot.
 */
export function createFlagsmithAdminPacer(options: FlagsmithAdminPaceOptions = {}): () => Promise<void> {
	const delayMs = Math.max(0, Math.floor(Number(options.delayMs) || 0));
	const sleep = options.sleep ?? defaultSleep;
	let nextAllowedAt = 0;
	return async () => {
		if (delayMs <= 0) return;
		const now = Date.now();
		const start = Math.max(now, nextAllowedAt);
		nextAllowedAt = start + delayMs;
		const wait = start - now;
		if (wait > 0) await sleep(wait);
	};
}
