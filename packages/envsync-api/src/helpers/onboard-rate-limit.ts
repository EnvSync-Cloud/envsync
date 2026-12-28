import { CacheClient } from "@/libs/cache";

export async function consumeRateLimit(
	key: string,
	max: number,
	windowSeconds: number,
): Promise<boolean> {
	const current = Number((await CacheClient.get(key)) ?? "0");
	if (!Number.isFinite(current) || current >= max) {
		return false;
	}
	await CacheClient.set(key, String(current + 1), windowSeconds);
	return true;
}
