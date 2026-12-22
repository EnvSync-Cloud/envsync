export type FlagsmithAdminRequester = (method: string, path: string, body?: unknown) => Promise<unknown>;

export function isFlagsmithRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function pathFromFlagsmithUrl(next: string, baseUrl: string): string | null {
	try {
		const parsed = new URL(next, baseUrl);
		const basePath = new URL(baseUrl).pathname.replace(/\/+$/, "");
		let path = parsed.pathname;
		if (basePath && (path === basePath || path.startsWith(`${basePath}/`))) {
			path = path.slice(basePath.length) || "/";
		}
		return `${path}${parsed.search}`;
	} catch {
		return next.startsWith("/") ? next : null;
	}
}

/** Follows Flagsmith `next` pages. Used for features, segments, and environments. */
export async function listFlagsmithAdminRows(
	path: string,
	input: { request: FlagsmithAdminRequester; baseUrl: string },
): Promise<Array<Record<string, unknown>>> {
	const rows: Array<Record<string, unknown>> = [];
	let next: string | null = path;
	while (next) {
		const payload = await input.request("GET", next);
		if (Array.isArray(payload)) {
			rows.push(...payload.filter(isFlagsmithRecord));
			next = null;
			continue;
		}
		if (isFlagsmithRecord(payload) && Array.isArray(payload.results)) {
			rows.push(...payload.results.filter(isFlagsmithRecord));
			next = typeof payload.next === "string" ? pathFromFlagsmithUrl(payload.next, input.baseUrl) : null;
			continue;
		}
		next = null;
	}
	return rows;
}
