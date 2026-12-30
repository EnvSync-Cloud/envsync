/**
 * Process-local permission cache.
 *
 * Keys are (org_id, user_id, relation, object). TTL is a backstop. Tuple
 * writes, role changes, and membership removal bump a generation so a revoked
 * allow cannot be served for the rest of the TTL. Checks that were already
 * in flight when the generation moved are not stored.
 *
 * org_id is empty when the caller could not attribute the check to an org.
 * Any org tuple change or org invalidation also bumps that unscoped generation,
 * because an app or env_type allow may be inherited from the org.
 */

const PERMISSION_CACHE_TTL_MS = 20_000;

export type PermissionCheck = {
	user: string;
	relation: string;
	object: string;
	orgId?: string;
};

type PermissionStamp = {
	orgId: string;
	orgGen: number;
	subjectGen: number;
	objectGen: number;
};

type PermissionEntry = PermissionStamp & {
	allowed: boolean;
	expiresAt: number;
};

type PermissionTuple = {
	user: string;
	relation: string;
	object: string;
};

const entries = new Map<string, PermissionEntry>();
const inflight = new Map<string, Promise<boolean>>();
const batchInflight = new Map<string, Promise<Map<string, boolean>>>();
const orgGens = new Map<string, number>();
const subjectGens = new Map<string, number>();
const objectGens = new Map<string, number>();

let unscopedGen = 0;
let now = (): number => Date.now();

export { PERMISSION_CACHE_TTL_MS };

export function permissionResultKey(check: PermissionCheck): string {
	return `${check.relation}:${check.object}`;
}

export function permissionSubjectKey(user: string): string {
	return user.startsWith("user:") ? user.slice("user:".length) : user;
}

export function permissionOrgId(check: PermissionCheck): string {
	if (check.orgId) return check.orgId;
	if (check.object.startsWith("org:")) return check.object.slice("org:".length);
	if (check.user.startsWith("org:")) return check.user.slice("org:".length).split("#")[0] ?? "";
	return "";
}

function cacheKey(check: PermissionCheck): string {
	return [permissionOrgId(check), permissionSubjectKey(check.user), check.relation, check.object].join("\0");
}

function stampOf(check: PermissionCheck): PermissionStamp {
	const orgId = permissionOrgId(check);
	return {
		orgId,
		orgGen: orgId ? (orgGens.get(orgId) ?? 0) : unscopedGen,
		subjectGen: subjectGens.get(permissionSubjectKey(check.user)) ?? 0,
		objectGen: objectGens.get(check.object) ?? 0,
	};
}

function flightKey(check: PermissionCheck): string {
	const stamp = stampOf(check);
	return `${cacheKey(check)}\0${stamp.orgGen}\0${stamp.subjectGen}\0${stamp.objectGen}`;
}

function sameStamp(left: PermissionStamp, right: PermissionStamp): boolean {
	return (
		left.orgId === right.orgId &&
		left.orgGen === right.orgGen &&
		left.subjectGen === right.subjectGen &&
		left.objectGen === right.objectGen
	);
}

function bump(generations: Map<string, number>, key: string): void {
	generations.set(key, (generations.get(key) ?? 0) + 1);
}

function orgIdFromTuple(tuple: PermissionTuple): string {
	if (tuple.object.startsWith("org:")) return tuple.object.slice("org:".length);
	if (tuple.user.startsWith("org:")) return tuple.user.slice("org:".length).split("#")[0] ?? "";
	return "";
}

export function peekPermission(check: PermissionCheck): boolean | undefined {
	const key = cacheKey(check);
	const entry = entries.get(key);
	if (!entry) return undefined;
	if (entry.expiresAt <= now() || !sameStamp(entry, stampOf(check))) {
		entries.delete(key);
		return undefined;
	}
	return entry.allowed;
}

function remember(check: PermissionCheck, allowed: boolean, captured: PermissionStamp): void {
	if (!sameStamp(captured, stampOf(check))) return;
	entries.set(cacheKey(check), {
		...captured,
		allowed,
		expiresAt: now() + PERMISSION_CACHE_TTL_MS,
	});
}

export function invalidatePermissionTuples(tuples: readonly PermissionTuple[]): void {
	for (const tuple of tuples) {
		bump(subjectGens, permissionSubjectKey(tuple.user));
		bump(objectGens, tuple.object);
		const orgId = orgIdFromTuple(tuple);
		if (orgId) {
			bump(orgGens, orgId);
			unscopedGen += 1;
		}
	}
}

export function invalidateOrgPermissions(orgId: string): void {
	bump(orgGens, orgId);
	unscopedGen += 1;
}

export function invalidateSubjectPermissions(user: string): void {
	bump(subjectGens, permissionSubjectKey(user));
}

export function resetPermissionCacheForTests(clock?: () => number): void {
	entries.clear();
	inflight.clear();
	batchInflight.clear();
	orgGens.clear();
	subjectGens.clear();
	objectGens.clear();
	unscopedGen = 0;
	now = clock ?? (() => Date.now());
}

export function setPermissionCacheClockForTests(clock: () => number): void {
	now = clock;
}

function dedupeChecks(checks: PermissionCheck[]): PermissionCheck[] {
	const seen = new Set<string>();
	const unique: PermissionCheck[] = [];
	for (const check of checks) {
		const key = flightKey(check);
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(check);
	}
	return unique;
}

export async function resolvePermissionChecks(
	checks: PermissionCheck[],
	loadMissing: (missing: PermissionCheck[]) => Promise<Map<string, boolean>>,
): Promise<Map<string, boolean>> {
	const results = new Map<string, boolean>();
	const pending: PermissionCheck[] = [];
	const waits: Array<Promise<void>> = [];

	for (const check of checks) {
		const resultKey = permissionResultKey(check);
		const cached = peekPermission(check);
		if (cached !== undefined) {
			results.set(resultKey, cached);
			continue;
		}

		const existing = inflight.get(flightKey(check));
		if (existing) {
			waits.push(
				existing.then(allowed => {
					results.set(resultKey, allowed);
				}),
			);
			continue;
		}

		pending.push(check);
	}

	const missing = dedupeChecks(pending);
	if (missing.length > 0) {
		const batchKey = missing.map(flightKey).sort().join("\n");
		let batchPromise = batchInflight.get(batchKey);
		if (!batchPromise) {
			const captured = new Map(missing.map(check => [flightKey(check), stampOf(check)]));
			const loadPromise = loadMissing(missing);
			batchPromise = loadPromise
				.then(loaded => {
					for (const check of missing) {
						const resultKey = permissionResultKey(check);
						const allowed = loaded.get(resultKey);
						if (allowed === undefined) {
							throw new Error(`OpenFGA batchCheck missing result for ${resultKey}`);
						}
						const stamp = captured.get(flightKey(check));
						if (stamp) remember(check, allowed, stamp);
					}
					return loaded;
				})
				.finally(() => {
					if (batchInflight.get(batchKey) === batchPromise) batchInflight.delete(batchKey);
				});
			batchInflight.set(batchKey, batchPromise);

			for (const check of missing) {
				const key = flightKey(check);
				const resultKey = permissionResultKey(check);
				const itemPromise = batchPromise
					.then(loaded => {
						const allowed = loaded.get(resultKey);
						if (allowed === undefined) {
							throw new Error(`OpenFGA batchCheck missing result for ${resultKey}`);
						}
						return allowed;
					})
					.finally(() => {
						if (inflight.get(key) === itemPromise) inflight.delete(key);
					});
				inflight.set(key, itemPromise);
			}
		}

		const loaded = await batchPromise;
		for (const check of pending) {
			const resultKey = permissionResultKey(check);
			const allowed = loaded.get(resultKey);
			if (allowed === undefined) {
				throw new Error(`OpenFGA batchCheck missing result for ${resultKey}`);
			}
			results.set(resultKey, allowed);
		}
	}

	await Promise.all(waits);
	return results;
}
