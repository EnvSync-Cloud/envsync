import { createHash } from "node:crypto";

export type CachedOpenApiDocument = {
	body: string;
	etag: string;
};

const documents = new Map<string, CachedOpenApiDocument>();
const inflight = new Map<string, Promise<CachedOpenApiDocument>>();
let buildCount = 0;

/**
 * Memoize the generated document once per process.
 * The route fingerprint keeps a second app in the same process (tests, or a
 * different module set) from serving another surface's spec. Production builds
 * one app, so the entry is computed once.
 */
export function openApiCacheKey(
	surface: string,
	version: string,
	routes: Iterable<{ method: string; path: string }>,
): string {
	const parts: string[] = [];
	for (const route of routes) {
		parts.push(`${route.method} ${route.path}`);
	}
	parts.sort();
	const fingerprint = createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 16);
	return `${surface}:${version}:${fingerprint}`;
}

export function openApiEtag(body: string): string {
	return `"${createHash("sha256").update(body).digest("hex")}"`;
}

export async function getMemoizedOpenApiDocument(
	key: string,
	build: () => Promise<unknown>,
): Promise<CachedOpenApiDocument> {
	const cached = documents.get(key);
	if (cached) return cached;

	let pending = inflight.get(key);
	if (!pending) {
		pending = (async () => {
			buildCount += 1;
			const body = JSON.stringify(await build());
			const entry = { body, etag: openApiEtag(body) };
			documents.set(key, entry);
			return entry;
		})().finally(() => {
			inflight.delete(key);
		});
		inflight.set(key, pending);
	}
	return pending;
}

/** Weak ETag compare (RFC 9110). `*` matches the current representation. */
export function ifNoneMatchSatisfied(header: string | undefined, etag: string): boolean {
	if (!header) return false;
	const expected = etagOpaqueTag(etag);
	if (!expected) return false;
	for (const part of header.split(",")) {
		const token = part.trim();
		if (token === "*") return true;
		const presented = etagOpaqueTag(token);
		if (presented !== null && presented === expected) return true;
	}
	return false;
}

function etagOpaqueTag(value: string): string | null {
	const trimmed = value.trim().replace(/^W\//i, "").trim();
	if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) return null;
	return trimmed.slice(1, -1);
}

export function openApiSpecBuildCountForTests(): number {
	return buildCount;
}

export function clearOpenApiSpecCacheForTests(): void {
	documents.clear();
	inflight.clear();
	buildCount = 0;
}
