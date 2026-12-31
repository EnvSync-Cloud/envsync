import { useProofReplayForTests } from "@/helpers/dpop";
import { useSingleUseStoreForTests } from "@/helpers/social-continue";
import { AppError } from "@/libs/errors";

const seen = new Set<string>();

useProofReplayForTests({
	async claim(jti: string) {
		if (seen.has(jti)) {
			throw new AppError("DPoP proof was already used", 401, "DPOP_REPLAYED");
		}
		seen.add(jti);
	},
});

// Social continue token single-use + the brief onboard lock both land here.
// Tests that need to assert replay / contention can reset the Map via the
// exported hook; production uses Redis `SETNX`.
const socialKeys = new Map<string, number>();

useSingleUseStoreForTests({
	async claim(key, ttlSeconds) {
		const now = Date.now();
		const existing = socialKeys.get(key);
		if (existing && existing > now) return false;
		socialKeys.set(key, now + ttlSeconds * 1000);
		return true;
	},
	async release(key) {
		socialKeys.delete(key);
	},
});
