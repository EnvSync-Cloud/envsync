import { describe, expect, test } from "bun:test";
import { inflateSync, gunzipSync } from "node:zlib";

import { Hono } from "hono";

import { compressJsonResponses } from "@/middlewares/compress.middleware";

function appWith(body: () => Response | Promise<Response>) {
	const app = new Hono();
	app.use(compressJsonResponses());
	app.get("/payload", () => body());
	return app;
}

describe("JSON response compression", () => {
	test("gzips a large JSON body and leaves a small one plain", async () => {
		const payload = { data: "x".repeat(2_000) };
		const app = appWith(() => Response.json(payload));
		const compressed = await app.request("/payload", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(compressed.headers.get("content-encoding")).toBe("gzip");
		expect(compressed.headers.get("vary")).toContain("Accept-Encoding");
		const text = gunzipSync(Buffer.from(await compressed.arrayBuffer())).toString();
		expect(JSON.parse(text)).toEqual(payload);

		const tiny = new Hono();
		tiny.use(compressJsonResponses());
		tiny.get("/payload", c => c.json({ ok: true }));
		const plain = await tiny.request("/payload", {
			headers: { "accept-encoding": "gzip" },
		});
		expect(plain.headers.get("content-encoding")).toBeNull();
		expect(await plain.json()).toEqual({ ok: true });
	});

	test("uses deflate when gzip is declined", async () => {
		const app = appWith(() => Response.json({ data: "y".repeat(2_000) }));
		const response = await app.request("/payload", {
			headers: { "accept-encoding": "gzip;q=0, deflate" },
		});
		expect(response.headers.get("content-encoding")).toBe("deflate");
		const text = inflateSync(Buffer.from(await response.arrayBuffer())).toString();
		expect(JSON.parse(text).data).toHaveLength(2_000);
	});

	test("does not buffer an event stream that stays open", async () => {
		const encoder = new TextEncoder();
		const stream = new ReadableStream({
			start(controller) {
				controller.enqueue(encoder.encode("data: hello\n\n"));
			},
		});
		const app = appWith(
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
		const app = appWith(() => Response.json({ data: "z".repeat(2_000) }));
		const response = await app.request("/payload", {
			headers: { "accept-encoding": "identity" },
		});
		expect(response.headers.get("content-encoding")).toBeNull();
		expect((await response.json()).data).toHaveLength(2_000);
	});
});
