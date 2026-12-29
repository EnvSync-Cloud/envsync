/**
 * Origin + path for traces and HTTP logs. Query, fragment, and userinfo are
 * dropped so credentials in the URL never reach telemetry. The live request
 * is left unchanged.
 */
export function telemetryHttpUrl(rawUrl: string): string {
	try {
		const parsed = new URL(rawUrl);
		parsed.username = "";
		parsed.password = "";
		parsed.search = "";
		parsed.hash = "";
		return parsed.href;
	} catch {
		const hashAt = rawUrl.indexOf("#");
		const withoutHash = hashAt === -1 ? rawUrl : rawUrl.slice(0, hashAt);
		const queryAt = withoutHash.indexOf("?");
		return queryAt === -1 ? withoutHash : withoutHash.slice(0, queryAt);
	}
}
