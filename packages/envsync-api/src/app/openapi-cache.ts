import { createHash } from "node:crypto";

export type CachedOpenApiDocument = {
	body: string;
	etag: string;
};

const documents = new Map<string, CachedOpenApiDocument>();
const inflight = new Map<string, Promise<CachedOpenApiDocument>>();
/**
 * hono-openapi's generateSpecs replaces each route's schema builder with a
 * `$ref` on first use and only then returns the component body. A later app
 * in the same process (tests, or a second surface) keeps the `$ref` but does
 * not receive the component. Keep the first body we see and copy it back.
 */
const retainedComponentSchemas = new Map<string, Record<string, unknown>>();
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
			const built = await build();
			retainOpenApiComponentSchemas(built);
			const body = JSON.stringify(built);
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

const SCHEMA_REF_PREFIX = "#/components/schemas/";

/** Fill `$ref`s whose component body was emitted by an earlier generateSpecs. */
export function retainOpenApiComponentSchemas(document: unknown): void {
	if (!document || typeof document !== "object") return;
	const doc = document as {
		components?: { schemas?: Record<string, Record<string, unknown>> };
	};
	const components = (doc.components ??= {});
	const schemas = (components.schemas ??= {});
	for (const [name, schema] of Object.entries(schemas)) {
		if (schema && typeof schema === "object" && !retainedComponentSchemas.has(name)) {
			retainedComponentSchemas.set(name, schema);
		}
	}

	const missing = new Set<string>();
	collectSchemaRefs(doc, missing);
	for (let pass = 0; pass < 8 && missing.size > 0; pass++) {
		let added = false;
		for (const name of [...missing]) {
			if (schemas[name]) {
				missing.delete(name);
				continue;
			}
			const retained = retainedComponentSchemas.get(name);
			if (!retained) continue;
			schemas[name] = retained;
			missing.delete(name);
			added = true;
			collectSchemaRefs(retained, missing);
		}
		if (!added) break;
	}
}

function collectSchemaRefs(value: unknown, into: Set<string>): void {
	if (!value || typeof value !== "object") return;
	if (Array.isArray(value)) {
		for (const item of value) collectSchemaRefs(item, into);
		return;
	}
	const record = value as Record<string, unknown>;
	const ref = record.$ref;
	if (typeof ref === "string" && ref.startsWith(SCHEMA_REF_PREFIX)) {
		const name = ref.slice(SCHEMA_REF_PREFIX.length);
		if (name) into.add(name);
	}
	for (const child of Object.values(record)) collectSchemaRefs(child, into);
}
