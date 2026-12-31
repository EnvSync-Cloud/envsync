import { Readable, pipeline } from "node:stream";
import { createDeflate, createGzip } from "node:zlib";

import type { MiddlewareHandler } from "hono";

const MIN_COMPRESS_BYTES = 1024;

/**
 * GET paths whose bodies are public, identical for every caller, and free of
 * secrets, tokens, credentials, and other auth material.
 * Authenticated API JSON is never compressed: those bodies mix secrets with
 * attacker-influenced text, which is the BREACH setting.
 */
const PUBLIC_COMPRESSIBLE_GET = new Set<string>(["/openapi"]);

function encodingQuality(header: string, name: string): number {
	let quality = 0;
	for (const part of header.split(",")) {
		const [token, ...params] = part.trim().toLowerCase().split(";").map(piece => piece.trim());
		if (!token) continue;
		const qParam = params.find(param => param.startsWith("q="));
		const q = qParam ? Number(qParam.slice(2)) : 1;
		if (!Number.isFinite(q) || q <= 0) continue;
		if (token === name || (name === "gzip" && token === "*")) quality = Math.max(quality, q);
	}
	return quality;
}

function pickEncoding(accept: string): "gzip" | "deflate" | null {
	if (encodingQuality(accept, "gzip") > 0) return "gzip";
	if (encodingQuality(accept, "deflate") > 0) return "deflate";
	return null;
}

function skipCompression(response: Response): boolean {
	if (!response.body || response.bodyUsed) return true;
	const type = (response.headers.get("content-type") ?? "").toLowerCase();
	if (type.includes("text/event-stream")) return true;
	if (!type.includes("application/json") && !type.includes("+json")) return true;
	const cacheControl = (response.headers.get("cache-control") ?? "").toLowerCase();
	if (cacheControl.includes("no-transform")) return true;
	if (cacheControl.includes("private") || cacheControl.includes("no-store")) return true;
	if ((response.headers.get("x-accel-buffering") ?? "").toLowerCase() === "no") return true;
	if (response.headers.get("content-encoding")) return true;
	if (response.headers.has("set-cookie")) return true;
	return false;
}

function isPublicCompressible(method: string, path: string, response: Response): boolean {
	if (method !== "GET") return false;
	if (!PUBLIC_COMPRESSIBLE_GET.has(path)) return false;
	const cacheControl = (response.headers.get("cache-control") ?? "").toLowerCase();
	if (!cacheControl.includes("public")) return false;
	return !skipCompression(response);
}

function withEncoding(response: Response, body: BodyInit, encoding: "gzip" | "deflate"): Response {
	const headers = new Headers(response.headers);
	headers.delete("content-length");
	headers.set("content-encoding", encoding);
	const vary = headers.get("vary");
	if (!vary) headers.set("vary", "Accept-Encoding");
	else if (!vary.toLowerCase().includes("accept-encoding")) {
		headers.set("vary", `${vary}, Accept-Encoding`);
	}
	return new Response(body, {
		status: response.status,
		statusText: response.statusText,
		headers,
	});
}

/** libuv compresses the stream. The handler thread does not run gzipSync over the body. */
function compressWebBody(body: ReadableStream<Uint8Array>, encoding: "gzip" | "deflate"): ReadableStream<Uint8Array> {
	const source = Readable.fromWeb(body);
	const compressor = encoding === "gzip" ? createGzip() : createDeflate();
	pipeline(source, compressor, () => undefined);
	return Readable.toWeb(compressor) as ReadableStream<Uint8Array>;
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
	const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
	const merged = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}

async function takePrefix(
	body: ReadableStream<Uint8Array>,
	minBytes: number,
): Promise<{ kind: "small"; bytes: Uint8Array } | { kind: "large"; stream: ReadableStream<Uint8Array> }> {
	const reader = body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (total < minBytes) {
			const { done, value } = await reader.read();
			if (done) return { kind: "small", bytes: concatChunks(chunks) };
			if (value && value.byteLength > 0) {
				chunks.push(value);
				total += value.byteLength;
			}
		}
	} catch (error) {
		await reader.cancel(error);
		throw error;
	}

	const prefix = concatChunks(chunks);
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(prefix);
		},
		async pull(controller) {
			try {
				const next = await reader.read();
				if (next.done) {
					controller.close();
					return;
				}
				if (next.value && next.value.byteLength > 0) controller.enqueue(next.value);
			} catch (error) {
				controller.error(error);
			}
		},
		cancel(reason) {
			return reader.cancel(reason);
		},
	});
	return { kind: "large", stream };
}

/**
 * Stream gzip or deflate for public JSON documents of at least 1 KB.
 * Event streams, cookies, and every authenticated API response are left as-is.
 */
export function compressJsonResponses(): MiddlewareHandler {
	return async (c, next) => {
		await next();
		const response = c.res;
		if (!isPublicCompressible(c.req.method, c.req.path, response) || !response.body) return;

		const encoding = pickEncoding(c.req.header("accept-encoding") ?? "");
		if (!encoding) return;

		const declared = response.headers.get("content-length");
		const declaredBytes = declared === null ? null : Number(declared);
		if (declaredBytes !== null && (!Number.isFinite(declaredBytes) || declaredBytes < MIN_COMPRESS_BYTES)) {
			return;
		}

		if (declaredBytes !== null) {
			c.res = withEncoding(response, compressWebBody(response.body, encoding), encoding);
			return;
		}

		const peeked = await takePrefix(response.body, MIN_COMPRESS_BYTES);
		if (peeked.kind === "small") {
			c.res = new Response(peeked.bytes, response);
			return;
		}
		c.res = withEncoding(response, compressWebBody(peeked.stream, encoding), encoding);
	};
}
