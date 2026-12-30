import { invalidateCache } from "@/helpers/cache";
import { CacheKeys, CacheTTL } from "@/helpers/cache-keys";
import { CacheClient } from "@/libs/cache";
import infoLogs, { LogTypes } from "@/libs/logger";

/** Existence bit only. Never store PEM or key material. */
const POSITIVE_EXISTENCE = "true";

export async function readPositiveSystemMemberCert(orgId: string, userId: string): Promise<boolean> {
	try {
		const cached = await CacheClient.get(CacheKeys.systemMemberCertProvisioned(orgId, userId));
		return cached === POSITIVE_EXISTENCE;
	} catch (err) {
		infoLogs(
			`Cache read error for system member cert org=${orgId} user=${userId}: ${err}`,
			LogTypes.ERROR,
			"CACHE:READ",
		);
		return false;
	}
}

export async function rememberPositiveSystemMemberCert(orgId: string, userId: string): Promise<void> {
	try {
		await CacheClient.set(
			CacheKeys.systemMemberCertProvisioned(orgId, userId),
			POSITIVE_EXISTENCE,
			CacheTTL.SHORT,
		);
	} catch (err) {
		infoLogs(
			`Cache write error for system member cert org=${orgId} user=${userId}: ${err}`,
			LogTypes.ERROR,
			"CACHE:WRITE",
		);
	}
}

export async function invalidatePositiveSystemMemberCert(orgId: string, userId: string): Promise<void> {
	await invalidateCache(CacheKeys.systemMemberCertProvisioned(orgId, userId));
}
