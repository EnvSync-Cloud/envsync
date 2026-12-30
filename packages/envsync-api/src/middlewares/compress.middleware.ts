import { deflateSync, gzipSync } from "node:zlib";

import type { MiddlewareHandler } from "hono";

const MIN_COMPRESS_BYTES = 1024;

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
	if (!response.body) return true;
	const type = (response.headers.get("content-type") ?? "").toLowerCase();
	if (type.includes("text/event-stream")) return true;
	if (!type.includes("application/json") && !type.includes("+json")) return true;
	const cacheControl = (response.headers.get("cache-control") ?? "").toLowerCase();
	if (cacheControl.includes("no-transform")) return true;
	if ((response.headers.get("x-accel-buffering") ?? "").toLowerCase() === "no") return true;
	if (response.headers.get("content-encoding")) return true;
	return false;
}

/**
 * gzip or deflate for JSON bodies at least 1 KB.
 * Event streams and no-transform responses are left untouched so frames are not buffered.
 */
export function compressJsonResponses(): MiddlewareHandler {
	return async (c, next) => {
		await next();
		const response = c.res;
		if (skipCompression(response)) return;

		const encoding = pickEncoding(c.req.header("accept-encoding") ?? "");
		if (!encoding) return;

		const declared = response.headers.get("content-length");
		if (declared !== null && Number(declared) < MIN_COMPRESS_BYTES) return;

		const bytes = new Uint8Array(await response.arrayBuffer());
		if (bytes.byteLength < MIN_COMPRESS_BYTES) {
			c.res = new Response(bytes, response);
			return;
		}

		const compressed = encoding === "gzip" ? gzipSync(bytes) : deflateSync(bytes);
		const headers = new Headers(response.headers);
		headers.delete("content-length");
		headers.set("content-encoding", encoding);
		headers.set("content-length", String(compressed.byteLength));
		const vary = headers.get("vary");
		if (!vary) headers.set("vary", "Accept-Encoding");
		else if (!vary.toLowerCase().includes("accept-encoding")) {
			headers.set("vary", `${vary}, Accept-Encoding`);
		}
		c.res = new Response(compressed, {
			status: response.status,
			statusText: response.statusText,
			headers,
		});
	};
}
