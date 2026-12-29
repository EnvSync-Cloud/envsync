/**
 * Ensure OpenAPI operationIds are unique for SDK codegen.
 *
 * Dual-mounted routes (core `/api/...` + manage `/api/v1/manage/...`) share the same
 * describeRoute() operationIds. Codegen (openapi-typescript-codegen / Fern) fails or
 * drops methods when ids collide.
 */

import { MANAGE_API_PREFIX } from "@/modules/load-modules";

type OpenApiOperation = {
	operationId?: string;
	[key: string]: unknown;
};

type OpenApiPathItem = Record<string, OpenApiOperation | unknown>;

export type OpenApiTagObject = {
	name: string;
	description?: string;
	[key: string]: unknown;
};

export type OpenApiDocument = {
	paths?: Record<string, OpenApiPathItem>;
	tags?: Array<OpenApiTagObject | string>;
	[key: string]: unknown;
};

const HTTP_METHODS = new Set([
	"get",
	"put",
	"post",
	"delete",
	"options",
	"head",
	"patch",
	"trace",
]);

function capitalize(id: string): string {
	if (!id) return id;
	return id.charAt(0).toUpperCase() + id.slice(1);
}

/**
 * Prefix manage-surface operationIds that collide with non-manage paths.
 * Mutates and returns the document for chaining.
 */
export function disambiguateOpenApiOperationIds<T extends OpenApiDocument>(doc: T): T {
	const paths = doc.paths;
	if (!paths) return doc;

	const coreIds = new Set<string>();
	const manageOps: Array<{ path: string; method: string; op: OpenApiOperation }> = [];

	for (const [path, item] of Object.entries(paths)) {
		if (!item || typeof item !== "object") continue;
		const isManage = path === MANAGE_API_PREFIX || path.startsWith(`${MANAGE_API_PREFIX}/`);
		for (const [method, raw] of Object.entries(item as OpenApiPathItem)) {
			if (!HTTP_METHODS.has(method.toLowerCase())) continue;
			if (!raw || typeof raw !== "object") continue;
			const op = raw as OpenApiOperation;
			const id = op.operationId;
			if (!id) continue;
			if (isManage) {
				manageOps.push({ path, method, op });
			} else {
				coreIds.add(id);
			}
		}
	}

	const used = new Set(coreIds);
	for (const { op } of manageOps) {
		const id = op.operationId!;
		if (!coreIds.has(id) && !used.has(id)) {
			used.add(id);
			continue;
		}
		// Collides with core (or another rewritten manage id) → manage-prefixed unique id.
		let next = `manage${capitalize(id)}`;
		let n = 2;
		while (used.has(next)) {
			next = `manage${capitalize(id)}${n}`;
			n += 1;
		}
		op.operationId = next;
		used.add(next);
	}

	return doc;
}

/**
 * hono-openapi leaves JSON request bodies optional.
 * These routes reject a missing body, so the document marks them required.
 */
const REQUIRED_REQUEST_BODIES = new Set([
	"setOwnPassword",
	"confirmMfa",
	"disableMfa",
	"finishPasskeyRegister",
	"renamePasskey",
]);

export function requireDocumentedRequestBodies<T extends OpenApiDocument>(doc: T): T {
	const paths = doc.paths;
	if (!paths) return doc;

	for (const item of Object.values(paths)) {
		if (!item || typeof item !== "object") continue;
		for (const [method, raw] of Object.entries(item as OpenApiPathItem)) {
			if (!HTTP_METHODS.has(method.toLowerCase())) continue;
			if (!raw || typeof raw !== "object") continue;
			const op = raw as OpenApiOperation & {
				requestBody?: { required?: boolean; content?: unknown } | { $ref?: string };
			};
			if (!op.operationId || !REQUIRED_REQUEST_BODIES.has(op.operationId)) continue;
			if (!op.requestBody || typeof op.requestBody !== "object" || !("content" in op.requestBody)) {
				continue;
			}
			op.requestBody.required = true;
		}
	}

	return doc;
}

/**
 * Scalar and the docs site drop a section when its name is missing from the
 * document `tags` array. Route `describeRoute` tags are not copied there, so
 * keep every description already declared and append any tag an operation uses.
 */
export function includeUsedOpenApiTags<T extends OpenApiDocument>(doc: T): T {
	const declared: OpenApiTagObject[] = [];
	const byName = new Map<string, OpenApiTagObject>();
	for (const raw of doc.tags ?? []) {
		const tag = tagObject(raw);
		if (!tag || byName.has(tag.name)) continue;
		byName.set(tag.name, tag);
		declared.push(tag);
	}

	const paths = doc.paths;
	if (paths) {
		for (const item of Object.values(paths)) {
			if (!item || typeof item !== "object") continue;
			for (const [method, raw] of Object.entries(item as OpenApiPathItem)) {
				if (!HTTP_METHODS.has(method.toLowerCase())) continue;
				if (!raw || typeof raw !== "object") continue;
				const tags = (raw as OpenApiOperation).tags;
				if (!Array.isArray(tags)) continue;
				for (const name of tags) {
					if (typeof name !== "string" || name.length === 0 || byName.has(name)) continue;
					const tag = { name };
					byName.set(name, tag);
					declared.push(tag);
				}
			}
		}
	}

	doc.tags = declared;
	return doc;
}

function tagObject(raw: OpenApiTagObject | string): OpenApiTagObject | undefined {
	if (typeof raw === "string") {
		return raw.length > 0 ? { name: raw } : undefined;
	}
	if (!raw || typeof raw !== "object" || typeof raw.name !== "string" || raw.name.length === 0) {
		return undefined;
	}
	return raw;
}

/** Collect operationIds; returns duplicates map id → paths. */
export function findDuplicateOperationIds(doc: OpenApiDocument): Map<string, string[]> {
	const byId = new Map<string, string[]>();
	const paths = doc.paths ?? {};
	for (const [path, item] of Object.entries(paths)) {
		if (!item || typeof item !== "object") continue;
		for (const [method, raw] of Object.entries(item as OpenApiPathItem)) {
			if (!HTTP_METHODS.has(method.toLowerCase())) continue;
			if (!raw || typeof raw !== "object") continue;
			const id = (raw as OpenApiOperation).operationId;
			if (!id) continue;
			const key = `${method.toUpperCase()} ${path}`;
			const list = byId.get(id) ?? [];
			list.push(key);
			byId.set(id, list);
		}
	}
	for (const [id, list] of [...byId.entries()]) {
		if (list.length < 2) byId.delete(id);
	}
	return byId;
}
