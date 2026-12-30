import { describe, expect, test } from "bun:test";
import { inflateSync, gunzipSync } from "node:zlib";

import { Hono } from "hono";

import { compressJsonResponses } from "@/middlewares/compress.middleware";

function publicJson(payload: unknown, extraHeaders?: HeadersInit) {
	return Response.json(payload, {
		headers: {
			"cache-control": "public, max-age=300",
			...Object.fromEntries(new Headers(extraHeaders).entries()),
		},
	});
}

function appWith(path: string, body: () => Response | Promise<Response>) {
	const app = new Hono();
	app.use(compressJsonResponses());
	app.get(path, () => body());
	return app;
}

describe("JSON response compression", () => {
	test("gzips a large public document and leaves a small one plain", async () => {
		const payload = { data: "x".repeat(2_000) };
		const app = appWith("/openapi", () => publicJson(payload));
		const compressed = await app.request("/openapi", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(compressed.headers.get("content-encoding")).toBe("gzip");
		expect(compressed.headers.get("content-length")).toBeNull();
		expect(compressed.headers.get("vary")).toContain("Accept-Encoding");
		const text = gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString();
		expect(JSON.parse(text)).toEqual(payload);

		const tiny = appWith("/openapi", () => publicJson({ ok: true }));
		const plain = await tiny.request("/openapi", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(plain.headers.get("content-encoding")).toBeNull();
		expect(await plain.json()).toEqual({ ok: true });
	});

	test("streams gzip when the public document has no content-length", async () => {
		const payload = JSON.stringify({ data: "x".repeat(2_000) });
		const bytes = new TextEncoder().encode(payload);
		const app = appWith("/openapi", () => {
			const stream = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(bytes.subarray(0, 100));
					controller.enqueue(bytes.subarray(100));
					controller.close();
				},
			});
			return new Response(stream, {
				headers: {
					"content-type": "application/json",
					"cache-control": "public, max-age=300",
				},
			});
		});
		const compressed = await app.request("/openapi", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(compressed.headers.get("content-encoding")).toBe("gzip");
		const text = gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString();
		expect(JSON.parse(text)).toEqual({ data: "x".repeat(2_000) });
	});

	test("uses deflate when gzip is declined", async () => {
		const app = appWith("/openapi", () => publicJson({ data: "y".repeat(2_000) }));
		const response = await app.request("/openapi", {
			headers: { "accept-encoding": "gzip;q=0, deflate" },
		});
		expect(response.headers.get("content-encoding")).toBe("deflate");
		const text = inflateSync(Buffer.from(await response.arrayBuffer())).toString();
		expect(JSON.parse(text).data).toHaveLength(2_000);
	});

	test("does not compress API JSON that can carry secrets or tokens", async () => {
		const payload = {
			token: "session-token",
			api_key: "eVs_example",
			data: "x".repeat(2_000),
		};
		const app = appWith("/api/secrets", () => Response.json(payload));
		const response = await app.request("/api/secrets", {
			headers: { "accept-encoding": "gzip, deflate" },
		});
		expect(response.headers.get("content-encoding")).toBeNull();
		expect(await response.json()).toEqual(payload);
	});

	test("does not compress a public path that sets a cookie or omits public cache control", async () => {
		const payload = { data: "x".repeat(2_000) };
		const cookieApp = appWith("/openapi", () =>
			publicJson(payload, { "set-cookie": "session=abc" }),
		);
		const cookieResponse = await cookieApp.request("/openapi", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(cookieResponse.headers.get("content-encoding")).toBeNull();
		expect(await cookieResponse.json()).toEqual(payload);

		const privateApp = appWith("/openapi", () =>
			Response.json(payload, { headers: { "cache-control": "private" } }),
		);
		const privateResponse = await privateApp.request("/openapi", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(privateResponse.headers.get("content-encoding")).toBeNull();
		expect((await privateResponse.json()).data).toHaveLength(2_000);
	});

	test("does not buffer an event stream that stays open", async () => {
		const encoder = new TextEncoder();
		const stream = new ReadableStream({
			start(controller) {
				controller.enqueue(encoder.encode("data: hello\n\n"));
			},
		});
		const app = appWith(
			"/payload",
			() =>
				new Response(stream, {
					headers: {
						"content-type": "text/event-stream",
						"cache-control": "no-cache, no-transform",
					},
				}),
		);
		const response = await Promise.race([
			app.request("/payload", { headers: { "accept-encoding": "gzip, deflate" } }),
			Bun.sleep(500).then(() => {
				throw new Error("event stream was buffered");
			}),
		]);
		expect(response.headers.get("content-encoding")).toBeNull();
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		const reader = response.body?.getReader();
		const chunk = await reader?.read();
		expect(new TextDecoder().decode(chunk?.value)).toBe("data: hello\n\n");
		await reader?.cancel();
	});

	test("does not compress when the client does not accept gzip or deflate", async () => {
		const app = appWith("/openapi", () => publicJson({ data: "z".repeat(2_000) }));
		const response = await app.request("/openapi", {
			headers: { "accept-encoding": "identity" },
		});
		expect(response.headers.get("content-encoding")).toBeNull();
		expect((await response.json()).data).toHaveLength(2_000);
	});
});
