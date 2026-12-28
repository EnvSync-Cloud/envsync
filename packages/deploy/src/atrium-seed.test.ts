import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { renderAtriumSeedScript } from "./atrium-seed";

type StoredClient = {
	secret: string;
	redirect_uris: string[];
	dpop_bound_access_tokens: boolean;
	require_pushed_authorization_requests: boolean;
	optional_scopes: string[];
	backchannel_logout_uri?: string;
	omit_dpop?: boolean;
};

const PUT_KEYS = [
	"optional_scopes",
	"dpop_bound_access_tokens",
	"require_pushed_authorization_requests",
	"backchannel_token_delivery_mode",
	"backchannel_client_notification_endpoint",
	"backchannel_authentication_request_signing_alg",
	"backchannel_logout_uri",
].sort();

function clientBody(id: string, client: StoredClient): string {
	const secret = JSON.stringify(client.secret);
	const redirects = JSON.stringify(client.redirect_uris);
	const optional = client.optional_scopes.length > 0
		? `,"optional_scopes":${JSON.stringify(client.optional_scopes)}`
		: "";
	const logout = client.backchannel_logout_uri
		? `,"backchannel_logout_uri":${JSON.stringify(client.backchannel_logout_uri).replaceAll("&", "\\u0026")}`
		: "";
	const dpop = client.omit_dpop ? "" : `,"dpop_bound_access_tokens":${client.dpop_bound_access_tokens}`;
	return `{"id":${JSON.stringify(id)},"secret":${secret},"redirect_uris":${redirects}${dpop},"require_pushed_authorization_requests":${client.require_pushed_authorization_requests}${optional}${logout}}`;
}

function startMock(
	clients: Map<string, StoredClient>,
	present: boolean,
	options: { webStatus?: number; cliStatus?: number; failWebAfterFirst?: boolean } = {},
) {
	const puts: Array<{ id: string; body: Record<string, unknown> }> = [];
	const scopes: string[] = [];
	const restores: string[] = [];
	const gets: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			if (request.method === "GET" && url.pathname === "/health") {
				return Response.json({ status: "ok" });
			}
			if (request.method === "POST" && url.pathname === "/oauth/token") {
				const form = await request.text();
				if (!form.includes("grant_type=client_credentials") || !form.includes("client_id=management")) {
					return Response.json({ error: "invalid_client" }, { status: 401 });
				}
				return Response.json({ access_token: "test-token", token_type: "Bearer" });
			}
			if (request.headers.get("authorization") !== "Bearer test-token") {
				return Response.json({ error: "invalid_token" }, { status: 401 });
			}
			if (request.method === "POST" && url.pathname === "/api/restore") {
				restores.push(await request.text());
				return Response.json({ status: "ok" });
			}
			if (request.method === "POST" && url.pathname === "/api/scopes") {
				const body = await request.json() as { name?: string };
				scopes.push(body.name ?? "");
				if (scopes.filter(name => name === body.name).length > 1) {
					return Response.json({ error: "already_exists" }, { status: 409 });
				}
				return Response.json({ name: body.name, optional: true }, { status: 201 });
			}
			const clientMatch = url.pathname.match(/^\/api\/clients\/([^/]+)$/);
			if (!clientMatch) return Response.json({ error: "not_found" }, { status: 404 });
			const id = decodeURIComponent(clientMatch[1]);
			if (request.method === "GET") {
				gets.push(id);
				const webReads = gets.filter(name => name === "envsync-web").length;
				if (id === "envsync-web" && options.failWebAfterFirst && webReads > 1) {
					return Response.json({ error: "server_error" }, { status: 500 });
				}
				if (id === "envsync-web" && options.webStatus) {
					return Response.json({ error: "server_error" }, { status: options.webStatus });
				}
				if (id === "envsync-cli" && options.cliStatus) {
					return Response.json({ error: "server_error" }, { status: options.cliStatus });
				}
				if (!present || !clients.has(id)) return Response.json({ error: "not_found" }, { status: 404 });
				return new Response(clientBody(id, clients.get(id)!), {
					headers: { "content-type": "application/json" },
				});
			}
			if (request.method === "PUT") {
				const body = await request.json() as Record<string, unknown>;
				puts.push({ id, body });
				const keys = Object.keys(body).sort();
				if (JSON.stringify(keys) !== JSON.stringify(PUT_KEYS)) {
					return Response.json({ error: "invalid_request", keys }, { status: 400 });
				}
				const client = clients.get(id);
				if (!client) return Response.json({ error: "not_found" }, { status: 404 });
				client.optional_scopes = body.optional_scopes as string[];
				client.dpop_bound_access_tokens = body.dpop_bound_access_tokens as boolean;
				if (typeof body.backchannel_logout_uri === "string" && body.backchannel_logout_uri !== "") {
					client.backchannel_logout_uri = body.backchannel_logout_uri;
				}
				return new Response(clientBody(id, client), {
					headers: { "content-type": "application/json" },
				});
			}
			return Response.json({ error: "not_found" }, { status: 404 });
		},
	});
	return { server, puts, scopes, restores, gets };
}

function runSeed(port: number, dir: string, extra: Record<string, string> = {}) {
	const scriptPath = join(dir, "seed.sh");
	writeFileSync(scriptPath, renderAtriumSeedScript());
	writeFileSync(join(dir, "clients.json"), "{\"version\":1,\"clients\":[]}\n");
	return new Promise<{ status: number; stdout: string; stderr: string }>((resolve, reject) => {
		const child = spawn("/bin/sh", [scriptPath], {
			env: {
				PATH: process.env.PATH ?? "",
				ATRIUM_BASE_URL: `http://127.0.0.1:${port}`,
				ATRIUM_MANAGEMENT_CLIENT_ID: "management",
				ATRIUM_MANAGEMENT_CLIENT_SECRET: "test-secret",
				ATRIUM_WEB_CLIENT_ID: "envsync-web",
				ATRIUM_CLI_CLIENT_ID: "envsync-cli",
				ATRIUM_CLIENTS_FILE: join(dir, "clients.json"),
				ATRIUM_SEED_WORKDIR: dir,
				...extra,
			},
		});
		let stdout = "";
		let stderr = "";
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
		}, 8000);
		child.stdout.on("data", chunk => {
			stdout += chunk.toString();
		});
		child.stderr.on("data", chunk => {
			stderr += chunk.toString();
		});
		child.on("error", reject);
		child.on("close", status => {
			clearTimeout(timer);
			resolve({ status: status ?? 1, stdout, stderr });
		});
	});
}

describe("atrium seed", () => {
	test("restores only when the web client is missing", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const mock = startMock(new Map(), false);
		try {
			const result = await runSeed(mock.server.port, dir);
			expect(result.status).toBe(0);
			expect(mock.restores).toEqual(["{\"version\":1,\"clients\":[]}\n"]);
			expect(mock.puts).toEqual([]);
			expect(mock.scopes).toEqual([]);
			expect(result.stderr).not.toContain("test-secret");
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("does not restore when the web client lookup fails", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const mock = startMock(new Map(), true, { webStatus: 500 });
		try {
			const result = await runSeed(mock.server.port, dir);
			expect(result.status).not.toBe(0);
			expect(mock.restores).toEqual([]);
			expect(mock.puts).toEqual([]);
			expect(result.stderr).toContain("atrium web client lookup failed (500)");
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("reuses the first web client lookup when a later lookup would fail", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const clients = new Map<string, StoredClient>([
			["envsync-web", {
				secret: "web-secret",
				redirect_uris: ["https://app.example/auth/callback"],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: [],
			}],
			["envsync-cli", {
				secret: "cli-secret",
				redirect_uris: [],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: ["token_vault"],
			}],
		]);
		const mock = startMock(clients, true, { failWebAfterFirst: true });
		try {
			const result = await runSeed(mock.server.port, dir);
			expect(result.status, result.stderr).toBe(0);
			expect(mock.restores).toEqual([]);
			expect(mock.gets.filter(id => id === "envsync-web")).toEqual(["envsync-web"]);
			expect(mock.puts.map(put => put.id)).toEqual(["envsync-web"]);
			expect(clients.get("envsync-web")?.optional_scopes).toEqual(["step_up"]);
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("skips a missing CLI client and still updates the web client", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const clients = new Map<string, StoredClient>([
			["envsync-web", {
				secret: "web-secret",
				redirect_uris: ["https://app.example/auth/callback"],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: [],
			}],
		]);
		const mock = startMock(clients, true);
		try {
			const result = await runSeed(mock.server.port, dir);
			expect(result.status, result.stderr).toBe(0);
			expect(mock.restores).toEqual([]);
			expect(mock.puts.map(put => put.id)).toEqual(["envsync-web"]);
			expect(result.stderr).toContain("atrium client envsync-cli is not present; left it unchanged");
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("fails when the optional CLI client lookup returns a server error", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const clients = new Map<string, StoredClient>([
			["envsync-web", {
				secret: "web-secret",
				redirect_uris: ["https://app.example/auth/callback"],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: [],
			}],
			["envsync-cli", {
				secret: "cli-secret",
				redirect_uris: [],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: ["token_vault"],
			}],
		]);
		const mock = startMock(clients, true, { cliStatus: 500 });
		try {
			const result = await runSeed(mock.server.port, dir);
			expect(result.status).not.toBe(0);
			expect(mock.restores).toEqual([]);
			expect(result.stderr).toContain("atrium client envsync-cli lookup failed (500)");
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("adds step_up to an existing web client without replacing the secret or redirects", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const clients = new Map<string, StoredClient>([
			["envsync-web", {
				secret: "super-secret\",\"dpop_bound_access_tokens\":false,\"x",
				redirect_uris: ["https://app.example/auth/callback"],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: ["mcp:agents.read"],
				backchannel_logout_uri: "https://app.example/logout?a=1&b=2",
			}],
			["envsync-cli", {
				secret: "cli-secret",
				redirect_uris: [],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: ["token_vault", "mcp:agents.read"],
			}],
		]);
		const mock = startMock(clients, true);
		try {
			const result = await runSeed(mock.server.port, dir);
			expect(result.status, result.stderr).toBe(0);
			expect(mock.restores).toEqual([]);
			expect(mock.scopes).toEqual(["token_vault", "step_up"]);
			expect(mock.puts.map(put => put.id)).toEqual(["envsync-web"]);
			expect(mock.puts[0]?.body).toEqual({
				optional_scopes: ["mcp:agents.read", "step_up"],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				backchannel_token_delivery_mode: "",
				backchannel_client_notification_endpoint: "",
				backchannel_authentication_request_signing_alg: "",
				backchannel_logout_uri: "https://app.example/logout?a=1&b=2",
			});
			expect(clients.get("envsync-web")?.secret).toContain("super-secret");
			expect(clients.get("envsync-web")?.redirect_uris).toEqual(["https://app.example/auth/callback"]);
			expect(clients.get("envsync-cli")?.optional_scopes).toEqual(["token_vault", "mcp:agents.read"]);
			expect(result.stderr).toContain("updated atrium client envsync-web optional scopes");
			expect(result.stderr).not.toContain("super-secret");
			expect(result.stdout).not.toContain("super-secret");

			const again = await runSeed(mock.server.port, dir);
			expect(again.status, again.stderr).toBe(0);
			expect(mock.puts).toHaveLength(1);
			expect(again.stderr).toContain("already allows the requested optional scopes");
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("keeps a false DPoP setting when merging scopes", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const clients = new Map<string, StoredClient>([
			["envsync-web", {
				secret: "web-secret",
				redirect_uris: ["https://app.example/auth/callback"],
				dpop_bound_access_tokens: false,
				require_pushed_authorization_requests: false,
				optional_scopes: [],
			}],
		]);
		const mock = startMock(clients, true);
		try {
			const result = await runSeed(mock.server.port, dir, { ATRIUM_CLI_CLIENT_ID: "" });
			expect(result.status, result.stderr).toBe(0);
			expect(mock.puts[0]?.body.dpop_bound_access_tokens).toBe(false);
			expect(clients.get("envsync-web")?.dpop_bound_access_tokens).toBe(false);
			expect(clients.get("envsync-web")?.optional_scopes).toEqual(["step_up"]);
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("does not update a client that has no DPoP setting", async () => {
		const dir = mkdtempSync(join(tmpdir(), "atrium-seed-"));
		const clients = new Map<string, StoredClient>([
			["envsync-web", {
				secret: "web-secret",
				redirect_uris: ["https://app.example/auth/callback"],
				dpop_bound_access_tokens: true,
				require_pushed_authorization_requests: false,
				optional_scopes: [],
				omit_dpop: true,
			}],
		]);
		const mock = startMock(clients, true);
		try {
			const result = await runSeed(mock.server.port, dir, { ATRIUM_CLI_CLIENT_ID: "" });
			expect(result.status).not.toBe(0);
			expect(mock.puts).toEqual([]);
			expect(result.stderr).toContain("missing dpop_bound_access_tokens");
			expect(result.stderr).not.toContain("web-secret");
		} finally {
			mock.server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
