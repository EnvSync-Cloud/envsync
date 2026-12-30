const flights = new Map<string, Promise<unknown>>();

/**
 * Coalesce concurrent misses for one key into a single loader call.
 * The key must already include the tenant. Callers for different keys never share a flight.
 */
export function singleflight<T>(key: string, task: () => Promise<T>): Promise<T> {
	const existing = flights.get(key);
	if (existing) return existing as Promise<T>;

	let start: () => void = () => undefined;
	const flight = new Promise<T>((resolve, reject) => {
		start = () => {
			task().then(resolve, reject);
		};
	});
	flights.set(key, flight);
	const finish = () => {
		if (flights.get(key) === flight) flights.delete(key);
	};
	flight.then(finish, finish);
	start();
	return flight;
}

export function resetSingleflightForTests(): void {
	flights.clear();
}
