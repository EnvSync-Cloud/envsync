#!/usr/bin/env bun
/**
 * Local MCP OAuth flow. Boots an isolated compose project and drives
 * DCR, consent, the org selector, and MCP calls. Does not call production.
 *
 *   bun run e2e:mcp-oauth
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { chromium, type Browser, type Page } from "playwright";

const ROOT = decodeURIComponent(new URL("../../..", import.meta.url).pathname);
const API_DIR = `${ROOT}/packages/envsync-api`;
const STATE = "/tmp/envsync-mcp-oauth-e2e";
const SHOTS = "/Users/bravo68web/envsync-pm/e2e-shots";
const PROJECT = "envsync-mcp-oauth-e2e";
const DB_NAME = "envsync_mcp_oauth_e2e";

const PORT = {
	postgres: 55433,
	redis: 56379,
	rustfs: 29000,
	rustfsHttp: 29001,
	mailpit: 18025,
	smtp: 11025,
	atrium: 18080,
	openfga: 18090,
	openfgaGrpc: 18091,
	minikmsDb: 15544,
	minikms: 15051,
	api: 14000,
	mcp: 14001,
} as const;

const ISSUER = `http://auth.localhost:${PORT.atrium}`;
const ATRIUM_INTERNAL = `http://127.0.0.1:${PORT.atrium}`;
const API = `http://127.0.0.1:${PORT.api}`;
const MCP = `http://127.0.0.1:${PORT.mcp}`;
const AUDIENCE = MCP;
const LOCAL_EMAIL = "mcp-oauth-e2e@example.com";

type Assertion = { id: number; name: string; pass: boolean; evidence: string };
type HttpResult = {
	status: number;
	json: Record<string, unknown> | null;
	list: unknown[] | null;
	www: string;
	headers: Headers;
};
type CallbackHit = { error: string | null; code: string | null };
type TokenClaims = { orgId: string; scopes: string[]; audOk: boolean; issOk: boolean };

const ASSERTION_NAMES = [
	"",
	"401 and discovery",
	"DCR rejected redirect",
	"PKCE plain rejected",
	"consent required and token vault optional",
	"org selector and bound org",
	"token vault scope",
	"cross-org forbidden",
	"unlinked org",
	"removed member",
	"CORS origin",
	"agent tokens",
	"backfill idempotent",
];

const assertions: Assertion[] = [];
const notes: string[] = [];
const children: Array<{ kill: () => void; exited: Promise<number> }> = [];
let browser: Browser | null = null;
let callbackStop: (() => void) | null = null;
let toreDown = false;
const secretValues: string[] = [];

function rememberSecret(value: string | undefined) {
	if (value && value.length >= 6 && !secretValues.includes(value)) secretValues.push(value);
}

function sleep(ms: number) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

function redact(text: string): string {
	let out = text;
	for (const secret of secretValues) out = out.split(secret).join("[redacted]");
	return out
		.replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//")
		.replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
		.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[jwt]")
		.replace(/[^\s]+@[^\s]+/g, "[email]")
		.replace(/([?&](?:code|code_challenge|code_verifier)=)[^&\s]+/gi, "$1[redacted]")
		.replace(/(client_secret|code_verifier|access_token|refresh_token|password|data_key)("?\s*[:=]\s*"?)[^&\s"]+/gi, "$1$2[redacted]");
}

function evidence(text: string): string {
	const cleaned = redact(text).replace(/\s+/g, " ").trim().slice(0, 280);
	if (/eyJ|Bearer |client_secret|code_verifier|@/.test(cleaned)) return "evidence redacted";
	return cleaned;
}

function phase(message: string) {
	console.log(`phase ${message}`);
}

function record(id: number, pass: boolean, detail: string) {
	if (assertions.some(item => item.id === id)) return;
	const row = { id, name: ASSERTION_NAMES[id] ?? String(id), pass, evidence: evidence(detail) };
	assertions.push(row);
	console.log(`${id} ${pass ? "pass" : "fail"} ${row.evidence}`);
}

function note(message: string) {
	const cleaned = evidence(message);
	notes.push(cleaned);
	console.log(`note ${cleaned}`);
}

function uuid(value: string, label: string) {
	if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
		throw new Error(`${label} was not an id`);
	}
	return value;
}

function baseProcessEnv(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const key of ["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG"]) {
		const value = process.env[key];
		if (value) env[key] = value;
	}
	if (!env.PATH) env.PATH = "/usr/bin:/bin";
	if (!env.HOME) env.HOME = "/tmp";
	return env;
}

function composeProcessEnv(): Record<string, string> {
	return {
		...baseProcessEnv(),
		COMPOSE_PROJECT_NAME: PROJECT,
		POSTGRES_PORT: String(PORT.postgres),
		POSTGRES_DB: DB_NAME,
		REDIS_PORT: String(PORT.redis),
		RUSTFS_PORT: String(PORT.rustfs),
		RUSTFS_HTTP_PORT: String(PORT.rustfsHttp),
		MAILPIT_PORT: String(PORT.mailpit),
		MAILPIT_SMTP_PORT: String(PORT.smtp),
		ATRIUM_PORT: String(PORT.atrium),
		OPENFGA_HTTP_PORT: String(PORT.openfga),
		OPENFGA_GRPC_PORT: String(PORT.openfgaGrpc),
		MINIKMS_DB_PORT: String(PORT.minikmsDb),
		MINIKMS_GRPC_PORT: String(PORT.minikms),
	};
}

async function run(cmd: string[], opts?: { cwd?: string; env?: Record<string, string>; allowFail?: boolean }) {
	const proc = Bun.spawn(cmd, {
		cwd: opts?.cwd ?? ROOT,
		env: opts?.env ?? composeProcessEnv(),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0 && !opts?.allowFail) {
		const detail = redact(`${cmd[0]} ${cmd[1] ?? ""} failed status=${code}\n${stderr.slice(-1200)}\n${stdout.slice(-400)}`);
		throw new Error(detail.slice(-1600));
	}
	return { code, stdout, stderr };
}

function compose(args: string[], allowFail = false) {
	return run(
		[
			"docker",
			"compose",
			"--project-name",
			PROJECT,
			"--project-directory",
			ROOT,
			"--env-file",
			`${STATE}/compose.env`,
			"-f",
			`${ROOT}/docker-compose.yaml`,
			"-f",
			`${STATE}/compose.override.yaml`,
			...args,
		],
		{ allowFail, env: composeProcessEnv() },
	);
}

async function readHttp(res: Response): Promise<HttpResult> {
	const www = res.headers.get("www-authenticate") ?? "";
	const text = await res.text();
	let json: Record<string, unknown> | null = null;
	let list: unknown[] | null = null;
	try {
		const parsed = JSON.parse(text) as unknown;
		if (Array.isArray(parsed)) list = parsed;
		else if (parsed && typeof parsed === "object") json = parsed as Record<string, unknown>;
	} catch {
		json = null;
	}
	return { status: res.status, json, list, www, headers: res.headers };
}

function flag(json: Record<string, unknown> | null, status: number): string {
	const code = typeof json?.code === "string" && /^[A-Z0-9_]+$/.test(json.code) ? json.code : "";
	const oauth = typeof json?.error === "string" && /^[a-z0-9_]+$/.test(json.error) ? json.error : "";
	return `status=${status} code=${code || oauth || "none"}`;
}

function wwwFlags(www: string) {
	return {
		insufficient: www.includes("insufficient_scope"),
		metadata: www.includes("resource_metadata="),
		vault: www.includes("token_vault"),
	};
}

async function waitFor(label: string, probe: () => Promise<boolean>, timeoutMs = 180000) {
	const start = Date.now();
	while (Date.now() - start < timeoutMs) {
		if (await probe()) return;
		await sleep(1000);
	}
	throw new Error(`${label} was not ready`);
}

async function portFree(port: number) {
	try {
		const server = Bun.serve({
			port,
			hostname: "127.0.0.1",
			fetch: () => new Response("busy"),
		});
		server.stop(true);
		return true;
	} catch {
		return false;
	}
}

function yamlScalar(text: string, section: string, key: string): string {
	const lines = text.split("\n");
	let inSection = false;
	for (const line of lines) {
		if (line === `${section}:`) {
			inSection = true;
			continue;
		}
		if (inSection && /^[A-Za-z0-9_]+:\s*$/.test(line)) break;
		const match = new RegExp(`^\\s+${key}:\\s*(.+)\\s*$`).exec(line);
		if (inSection && match) {
			const trimmed = match[1].replace(/\s+#.*$/, "").trim();
			if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
				return trimmed.slice(1, -1);
			}
			return trimmed;
		}
	}
	throw new Error(`missing ${section}.${key}`);
}

function readSeedSecrets(): Record<string, string> {
	const raw = readFileSync(`${ROOT}/docker/atrium/clients.json`, "utf8");
	const doc = JSON.parse(raw) as { clients?: Array<{ id?: string; secret?: string }> };
	const out: Record<string, string> = {};
	for (const client of doc.clients ?? []) {
		if (client.id && client.secret) out[client.id] = client.secret;
	}
	for (const id of ["envsync-web", "envsync-api", "envsync-e2e", "envsync-agent-dcr"]) {
		if (!out[id]) throw new Error("a seed client secret is missing");
	}
	return out;
}

function writeOverlay() {
	mkdirSync(STATE, { recursive: true });
	mkdirSync(SHOTS, { recursive: true });
	const source = readFileSync(`${ROOT}/docker/atrium/config.yaml`, "utf8");
	const optionalScopes = [
		"  optional_scopes:",
		"    - name: token_vault",
		'      label: "Provide agent access to Token Vault"',
		"",
	].join("\n");
	const next = source
		.replaceAll("issuer: http://auth.localhost:8080", `issuer: http://auth.localhost:${PORT.atrium}`)
		.replace("org:\n  enabled: false", "org:\n  enabled: true")
		.replace("    - token_vault\n\nsmtp:", `    - token_vault\n${optionalScopes}smtp:`);
	if (!next.includes(`issuer: http://auth.localhost:${PORT.atrium}`)) throw new Error("issuer overlay missing");
	if (!/org:\n  enabled: true/.test(next)) throw new Error("org overlay missing");
	if (!next.includes("optional_scopes:")) throw new Error("optional scope overlay missing");
	writeFileSync(`${STATE}/atrium-config.yaml`, next, { mode: 0o600 });
	const composeEnv = Object.entries(composeProcessEnv())
		.filter(([key]) => key === "COMPOSE_PROJECT_NAME" || key.endsWith("_PORT") || key === "POSTGRES_DB")
		.map(([key, value]) => `${key}=${value}`)
		.join("\n");
	writeFileSync(`${STATE}/compose.env`, `${composeEnv}\n`, { mode: 0o600 });
	const branding = `${ROOT}/docker/atrium/branding`;
	const override = [
		`name: ${PROJECT}`,
		"services:",
		"  atrium:",
		"    volumes: !override",
		`      - ${STATE}/atrium-config.yaml:/app/config.yaml:ro`,
		`      - ${branding}/templates:/branding/templates:ro`,
		`      - ${branding}/assets:/branding/assets:ro`,
		`      - ${branding}/email:/branding/email:ro`,
		"",
	].join("\n");
	writeFileSync(`${STATE}/compose.override.yaml`, override, { mode: 0o600 });
	const managementSecret = yamlScalar(next, "management", "client_secret");
	const seeds = readSeedSecrets();
	rememberSecret(managementSecret);
	rememberSecret(yamlScalar(next, "security", "data_key"));
	for (const secret of Object.values(seeds)) rememberSecret(secret);
	return { managementSecret, seeds };
}

async function assertOverlayMounted() {
	const { stdout } = await compose(["config", "--format", "json"]);
	const parsed = JSON.parse(stdout) as {
		services?: { atrium?: { volumes?: Array<{ source?: string; target?: string }> } };
	};
	const volumes = parsed.services?.atrium?.volumes ?? [];
	const configMount = volumes.find(item => item.target === "/app/config.yaml");
	if (!configMount?.source?.endsWith("/atrium-config.yaml")) throw new Error("atrium config overlay was not mounted");
	if (volumes.some(item => (item.source ?? "").endsWith("/docker/atrium/config.yaml"))) {
		throw new Error("shared atrium config is still mounted");
	}
}

function spool(stream: ReadableStream<Uint8Array> | null, file: string) {
	if (!stream) return Promise.resolve();
	return (async () => {
		const writer = Bun.file(file).writer();
		const reader = stream.getReader();
		const decoder = new TextDecoder();
		let buf = "";
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buf += decoder.decode(value, { stream: true });
			const cut = buf.lastIndexOf("\n");
			if (cut < 0) continue;
			writer.write(redact(buf.slice(0, cut + 1)));
			buf = buf.slice(cut + 1);
		}
		if (buf) writer.write(redact(buf));
		await writer.end();
	})();
}

function startProcess(script: string, env: Record<string, string>, logName: string) {
	const proc = Bun.spawn([process.execPath, "run", script], {
		cwd: API_DIR,
		env,
		stdout: "pipe",
		stderr: "pipe",
	});
	void spool(proc.stdout, `${STATE}/${logName}.log`);
	void spool(proc.stderr, `${STATE}/${logName}.err`);
	const handle = { kill: () => proc.kill(), exited: proc.exited };
	children.push(handle);
	return proc;
}

async function tailFile(file: string) {
	if (!existsSync(file)) return;
	const text = await Bun.file(file).text();
	const lines = text.split("\n").slice(-25).join("\n");
	console.error(evidence(lines));
}

function childEnv(input: {
	storeId: string;
	modelId: string;
	managementSecret: string;
	seeds: Record<string, string>;
	platformToken: string;
}): Record<string, string> {
	const minikms = `${ROOT}/docker/minikms`;
	return {
		...baseProcessEnv(),
		SKIP_ROOT_ENV: "1",
		SKIP_ROOT_ENV_WRITE: "1",
		NODE_ENV: "development",
		PORT: String(PORT.api),
		MCP_PORT: String(PORT.mcp),
		DB_LOGGING: "false",
		DB_AUTO_MIGRATE: "true",
		DATABASE_SSL: "false",
		DATABASE_HOST: "127.0.0.1",
		DATABASE_PORT: String(PORT.postgres),
		DATABASE_USER: "postgres",
		DATABASE_PASSWORD: "postgres",
		DATABASE_NAME: DB_NAME,
		S3_BUCKET: "envsync-mcp-oauth-e2e",
		S3_REGION: "us-east-1",
		S3_ACCESS_KEY: "rustfsadmin",
		S3_SECRET_KEY: "rustfsadmin",
		S3_ENDPOINT: `http://127.0.0.1:${PORT.rustfs}`,
		S3_BUCKET_URL: `http://127.0.0.1:${PORT.rustfs}/envsync-mcp-oauth-e2e`,
		CACHE_ENV: "production",
		REDIS_URL: `redis://127.0.0.1:${PORT.redis}`,
		SMTP_HOST: "127.0.0.1",
		SMTP_PORT: String(PORT.smtp),
		SMTP_SECURE: "false",
		SMTP_FROM: "noreply@localhost",
		ATRIUM_INTERNAL_URL: ATRIUM_INTERNAL,
		ATRIUM_PUBLIC_URL: ISSUER,
		ATRIUM_ISSUER: ISSUER,
		ATRIUM_MANAGEMENT_CLIENT_ID: "management",
		ATRIUM_MANAGEMENT_CLIENT_SECRET: input.managementSecret,
		ATRIUM_WEB_CLIENT_ID: "envsync-web",
		ATRIUM_WEB_CLIENT_SECRET: input.seeds["envsync-web"],
		ATRIUM_CLI_CLIENT_ID: "envsync-cli",
		ATRIUM_API_CLIENT_ID: "envsync-api",
		ATRIUM_API_CLIENT_SECRET: input.seeds["envsync-api"],
		ATRIUM_E2E_CLIENT_ID: "envsync-e2e",
		ATRIUM_E2E_CLIENT_SECRET: input.seeds["envsync-e2e"],
		ATRIUM_AGENT_DCR_CLIENT_ID: "envsync-agent-dcr",
		ATRIUM_AGENT_DCR_CLIENT_SECRET: input.seeds["envsync-agent-dcr"],
		ATRIUM_WEB_REDIRECT_URI: `${API}/api/access/web/callback`,
		ATRIUM_WEB_CALLBACK_URL: `${API}/auth/callback`,
		ATRIUM_API_REDIRECT_URI: `${API}/api/access/api/callback`,
		LANDING_PAGE_URL: API,
		DASHBOARD_URL: API,
		API_URL: API,
		MANAGEMENT_API_URL: `${API}/api/v1/manage`,
		MCP_PUBLIC_BASE_URL: MCP,
		MCP_RESOURCE_PATH: "/",
		MCP_TOKEN_VAULT_RESOURCE_PATH: "/token_vault",
		MCP_API_ALIASES: "true",
		MCP_DCR_ENABLED: "true",
		ENVSYNC_EDITION: "enterprise",
		ENVSYNC_DEPLOYMENT_MODE: "hosted",
		ENVSYNC_MANAGEMENT_ENABLED: "true",
		ENVSYNC_SINGLE_ORG_MODE: "false",
		ENVSYNC_LICENSE_ENFORCEMENT: "false",
		ENVSYNC_LICENSE_MODE: "certificate",
		ENVSYNC_OBSERVABILITY_ENABLED: "false",
		ENVSYNC_PLATFORM_ADMIN_TOKEN: input.platformToken,
		ENVSYNC_POSTHOG_DISABLED: "true",
		OPENFGA_API_URL: `http://127.0.0.1:${PORT.openfga}`,
		OPENFGA_STORE_ID: input.storeId,
		OPENFGA_MODEL_ID: input.modelId,
		MINIKMS_GRPC_ADDR: `localhost:${PORT.minikms}`,
		MINIKMS_TLS_ENABLED: "true",
		MINIKMS_TLS_CA_CERT_FILE: `${minikms}/grpc-ca-cert.dev.pem`,
		MINIKMS_TLS_CLIENT_CERT_FILE: `${minikms}/grpc-client-cert.dev.pem`,
		MINIKMS_TLS_CLIENT_KEY_FILE: `${minikms}/grpc-client-key.dev.pem`,
		OTEL_SDK_DISABLED: "true",
		TOKEN_VAULT: "on",
	};
}

async function httpOk(url: string) {
	try {
		const res = await fetch(url);
		return res.ok;
	} catch {
		return false;
	}
}

async function healthOk(url: string) {
	try {
		const res = await fetch(url);
		if (!res.ok) return false;
		const body = (await res.json()) as { status?: string };
		return body.status === "ok!";
	} catch {
		return false;
	}
}

async function tcpOpen(port: number) {
	const result = await run(["nc", "-z", "-G", "2", "127.0.0.1", String(port)], { allowFail: true, env: baseProcessEnv() });
	return result.code === 0;
}

async function psql(sql: string) {
	const result = await compose(["exec", "-T", "postgres", "psql", "-U", "postgres", "-d", DB_NAME, "-tAc", sql]);
	return result.stdout.trim();
}

async function serviceState(service: string) {
	const { stdout } = await compose(["ps", "-a", "--format", "{{.Service}} {{.State}} {{.ExitCode}}"], true);
	const line = stdout
		.split("\n")
		.map(item => item.trim())
		.find(item => item.startsWith(`${service} `));
	if (!line) return null;
	const [, state, exitCode] = line.split(/\s+/);
	return { state: (state ?? "").toLowerCase(), exitCode };
}

async function waitExit(service: string) {
	await waitFor(
		service,
		async () => {
			const state = await serviceState(service);
			if (!state) return false;
			if (state.state === "exited" && state.exitCode === "0") return true;
			if (state.state === "exited") throw new Error(`${service} exit=${state.exitCode ?? "unknown"}`);
			return false;
		},
		180000,
	);
}

function pkcePair() {
	const verifier = randomBytes(32).toString("base64url");
	const challenge = createHash("sha256").update(verifier).digest("base64url");
	return { verifier, challenge };
}

function claimsOf(token: string): TokenClaims {
	const part = token.split(".")[1] ?? "";
	const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
	const orgId = typeof payload.org_id === "string" ? payload.org_id : "";
	const scopes = typeof payload.scope === "string" ? payload.scope.split(/\s+/).filter(Boolean) : [];
	const aud = payload.aud;
	const audOk = aud === AUDIENCE || (Array.isArray(aud) && aud.includes(AUDIENCE));
	return { orgId, scopes, audOk, issOk: payload.iss === ISSUER };
}

function toolNames(json: Record<string, unknown> | null): string[] {
	const result = json?.result;
	if (!result || typeof result !== "object") return [];
	const tools = (result as { tools?: unknown }).tools;
	if (!Array.isArray(tools)) return [];
	return tools.map(tool => {
		if (typeof tool === "string") return tool;
		if (tool && typeof tool === "object" && "name" in tool && typeof tool.name === "string") return tool.name;
		return "";
	});
}

async function mcpCall(path: string, token: string | null, body: unknown, headers: Record<string, string> = {}) {
	const res = await fetch(`${MCP}${path}`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json",
			...(token ? { authorization: `Bearer ${token}` } : {}),
			...headers,
		},
		body: JSON.stringify(body),
	});
	return readHttp(res);
}

function rpc(method: string, params?: Record<string, unknown>) {
	return { jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) };
}

function toolCall(name: string, args: Record<string, unknown> = {}) {
	return rpc("tools/call", { name, arguments: args });
}

function startCallback() {
	const waiters = new Map<string, (hit: CallbackHit) => void>();
	const server = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch(req) {
			const url = new URL(req.url);
			if (url.pathname !== "/callback") return new Response("no", { status: 404 });
			const state = url.searchParams.get("state") ?? "";
			const hit = { error: url.searchParams.get("error"), code: url.searchParams.get("code") };
			waiters.get(state)?.(hit);
			waiters.delete(state);
			return new Response("ok", { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
		},
	});
	callbackStop = () => server.stop(true);
	return {
		port: server.port ?? 0,
		wait(state: string) {
			return new Promise<CallbackHit>((resolve, reject) => {
				const timer = setTimeout(() => {
					waiters.delete(state);
					reject(new Error("callback timed out"));
				}, 90000);
				waiters.set(state, hit => {
					clearTimeout(timer);
					resolve(hit);
				});
			});
		},
	};
}

async function scrubAndShoot(page: Page, file: string) {
	await page.evaluate(`(() => {
		const scrub = (value) => value
			.replace(/[^\\s@]+@[^\\s@]+/g, "user")
			.replace(/eyJ[A-Za-z0-9_-]+/g, "")
			.replace(/Bearer\\s+\\S+/gi, "");
		const walk = (node) => {
			if (node.nodeType === Node.TEXT_NODE) {
				const value = node.nodeValue || "";
				if (/@|eyJ|Bearer/i.test(value)) node.nodeValue = scrub(value);
				return;
			}
			node.childNodes.forEach(walk);
		};
		if (document.body) walk(document.body);
		document.querySelectorAll("h1").forEach((node) => {
			const value = (node.textContent || "").trim();
			if (value && !/\\s/.test(value)) node.textContent = "Local MCP";
		});
		document.querySelectorAll("input").forEach((input) => {
			const type = (input.getAttribute("type") || "").toLowerCase();
			if (type === "checkbox" || type === "radio" || type === "hidden" || type === "submit" || type === "button") return;
			input.value = "";
		});
	})()`);
	const text = await page.locator("body").innerText();
	if (/@|eyJ|Bearer/i.test(text)) throw new Error("visible text was not scrubbed");
	await page.screenshot({ path: file, fullPage: true });
}

async function loginIfNeeded(page: Page, password: string) {
	const deadline = Date.now() + 30000;
	while (Date.now() < deadline) {
		if (await page.locator('form[action="/consent"], form[action="/organization"]').count()) return;
		if (await page.locator("#password").count()) {
			await page.fill("#password", password);
			await page.locator("button.primary").click();
			await page.waitForLoadState("domcontentloaded");
			continue;
		}
		if (await page.locator("#username").count()) {
			await page.fill("#username", LOCAL_EMAIL);
			await page.locator("button.primary").click();
			await page.waitForLoadState("domcontentloaded");
			continue;
		}
		await sleep(200);
	}
	throw new Error(`login did not reach consent path=${safePath(page.url())}`);
}

function safePath(raw: string) {
	try {
		return new URL(raw).pathname;
	} catch {
		return "url";
	}
}

function authorizeUrl(input: { clientId: string; redirect: string; state: string; challenge: string; method: string }) {
	const url = new URL(`${ISSUER}/oauth/authorize`);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", input.clientId);
	url.searchParams.set("redirect_uri", input.redirect);
	url.searchParams.set("scope", "openid profile token_vault");
	url.searchParams.set("state", input.state);
	url.searchParams.set("code_challenge", input.challenge);
	url.searchParams.set("code_challenge_method", input.method);
	url.searchParams.set("resource", AUDIENCE);
	url.searchParams.set("prompt", "consent");
	return url.toString();
}

async function exchange(input: { clientId: string; redirect: string; code: string; verifier: string }) {
	const res = await fetch(`${ISSUER}/oauth/token`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code: input.code,
			redirect_uri: input.redirect,
			client_id: input.clientId,
			code_verifier: input.verifier,
			resource: AUDIENCE,
		}),
	});
	const body = await readHttp(res);
	const token = typeof body.json?.access_token === "string" ? body.json.access_token : "";
	return { status: body.status, error: typeof body.json?.error === "string" ? body.json.error : "", token };
}

async function managementToken(secret: string) {
	const res = await fetch(`${ISSUER}/oauth/token`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "client_credentials",
			client_id: "management",
			client_secret: secret,
			scope: "management",
		}),
	});
	const body = await readHttp(res);
	const token = typeof body.json?.access_token === "string" ? body.json.access_token : "";
	if (!token) throw new Error(`management token ${flag(body.json, body.status)}`);
	return token;
}

async function passwordGrant(secret: string, password: string) {
	const res = await fetch(`${ISSUER}/oauth/token`, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "password",
			client_id: "envsync-e2e",
			client_secret: secret,
			username: LOCAL_EMAIL,
			password,
			scope: "openid profile email",
		}),
	});
	const body = await readHttp(res);
	const token = typeof body.json?.access_token === "string" ? body.json.access_token : "";
	if (!token) throw new Error(`password grant ${flag(body.json, body.status)}`);
	return token;
}

async function provision(platformToken: string, body: Record<string, unknown>) {
	const res = await fetch(`${API}/api/platform/organizations`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			"X-EnvSync-Platform-Token": platformToken,
		},
		body: JSON.stringify(body),
	});
	const parsed = await readHttp(res);
	if (parsed.status !== 200 && parsed.status !== 201) {
		throw new Error(`provision ${flag(parsed.json, parsed.status)}`);
	}
	const orgId = uuid(String(parsed.json?.org_id ?? ""), "org");
	const userId = uuid(String(parsed.json?.user_id ?? ""), "user");
	const authServiceId = uuid(String(parsed.json?.auth_service_id ?? ""), "directory user");
	return { orgId, userId, authServiceId, slug: String(parsed.json?.org_slug ?? "") };
}

async function setDirectoryPassword(mgmt: string, userId: string, password: string) {
	const res = await fetch(`${ISSUER}/api/users/${userId}/password`, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${mgmt}` },
		body: JSON.stringify({ password }),
	});
	const body = await readHttp(res);
	if (body.status !== 200) throw new Error(`password set ${flag(body.json, body.status)}`);
}

async function atriumOrg(mgmt: string, idOrSlug: string) {
	const res = await fetch(`${ISSUER}/api/orgs/${encodeURIComponent(idOrSlug)}`, {
		headers: { authorization: `Bearer ${mgmt}` },
	});
	const body = await readHttp(res);
	if (body.status !== 200) throw new Error(`atrium org ${flag(body.json, body.status)}`);
	const id = typeof body.json?.id === "string" ? body.json.id : "";
	const slug = typeof body.json?.slug === "string" ? body.json.slug : "";
	if (!id || !slug) throw new Error("atrium org response incomplete");
	return { id, slug };
}

async function memberPresent(mgmt: string, orgId: string, userId: string) {
	const res = await fetch(`${ISSUER}/api/orgs/${encodeURIComponent(orgId)}/members`, {
		headers: { authorization: `Bearer ${mgmt}` },
	});
	const body = await readHttp(res);
	if (body.status !== 200 || !body.list) return false;
	return body.list.some(item => item && typeof item === "object" && (item as { user_id?: string }).user_id === userId);
}

async function ensureBucket(env: Record<string, string>) {
	const script = `
		import { S3Client, CreateBucketCommand } from "@aws-sdk/client-s3";
		const client = new S3Client({
			region: process.env.S3_REGION,
			endpoint: process.env.S3_ENDPOINT,
			forcePathStyle: true,
			credentials: { accessKeyId: process.env.S3_ACCESS_KEY, secretAccessKey: process.env.S3_SECRET_KEY },
		});
		try {
			await client.send(new CreateBucketCommand({ Bucket: process.env.S3_BUCKET }));
			console.log("bucket created");
		} catch (err) {
			const name = err && typeof err === "object" && "name" in err ? String(err.name) : "error";
			if (name === "BucketAlreadyOwnedByYou" || name === "BucketAlreadyExists") console.log("bucket exists");
			else {
				console.error("bucket failed name=" + name);
				process.exit(1);
			}
		}
	`;
	await run([process.execPath, "-e", script], { cwd: API_DIR, env });
}

async function openfgaInit() {
	const result = await run([process.execPath, "run", "scripts/e2e/mcp-oauth/openfga-init.ts"], {
		cwd: ROOT,
		env: { ...baseProcessEnv(), OPENFGA_API_URL: `http://127.0.0.1:${PORT.openfga}`, SKIP_ROOT_ENV: "1" },
	});
	const store = /^STORE (\S+)$/m.exec(result.stdout)?.[1] ?? "";
	const model = /^MODEL (\S+)$/m.exec(result.stdout)?.[1] ?? "";
	if (!store || !model) throw new Error("openfga init did not return ids");
	return { storeId: store, modelId: model };
}

async function linkRow(orgId: string) {
	const row = await psql(
		`SELECT status || ' ' || COALESCE(atrium_org_id::text, 'none') FROM atrium_org_link WHERE org_id = '${uuid(orgId, "org")}'`,
	);
	const [status, atriumOrgId] = row.split(/\s+/);
	return { status: status ?? "missing", atriumOrgId: atriumOrgId ?? "none" };
}

async function counts() {
	const links = await psql("SELECT count(*) FROM atrium_org_link");
	const users = await psql("SELECT count(*) FROM users");
	return `${links.trim()} users=${users.trim()}`;
}

function summaryOf(text: string) {
	const line = text.split("\n").find(item => item.startsWith("summary "));
	if (!line) return null;
	const read = (key: string) => Number(new RegExp(`${key}=(\\d+)`).exec(line)?.[1] ?? "NaN");
	return { line, creates: read("creates"), updates: read("updates"), failures: read("failures") };
}

async function runBackfill(env: Record<string, string>, apply: boolean) {
	const result = await run(
		[process.execPath, "run", "scripts/atrium-org-backfill.ts", "--delay-ms", "0", ...(apply ? ["--apply"] : [])],
		{ cwd: API_DIR, env, allowFail: true },
	);
	const combined = `${result.stdout}\n${result.stderr}`;
	const leaked = /@|Bearer |eyJ/.test(combined);
	const summary = summaryOf(redact(combined));
	return { code: result.code, leaked, summary };
}

async function registerClient(redirect: string, uris: string[]) {
	const res = await fetch(`${ISSUER}/oauth/register`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			client_name: "Local MCP",
			redirect_uris: uris,
			token_endpoint_auth_method: "none",
			grant_types: ["authorization_code"],
			response_types: ["code"],
		}),
	});
	const body = await readHttp(res);
	const clientId = typeof body.json?.client_id === "string" ? body.json.client_id : "";
	const hasSecret = Boolean(body.json && "client_secret" in body.json);
	return { status: body.status, error: typeof body.json?.error === "string" ? body.json.error : "", clientId, hasSecret, redirect };
}

async function consentFacts(page: Page) {
	const labels = (await page.locator("button").allInnerTexts()).join(" ");
	const boxes = await page.locator('input[name="optional_scope"]').evaluateAll(nodes =>
		nodes.map(node => ({
			value: (node as HTMLInputElement).value,
			required: (node as HTMLInputElement).required,
		})),
	);
	const vault = boxes.find(box => box.value === "token_vault");
	return {
		allow: /allow/i.test(labels),
		deny: /deny/i.test(labels),
		skip: /skip/i.test(labels),
		vaultOptional: Boolean(vault) && vault?.required === false,
		onlyVault: boxes.length === 1 && boxes[0]?.value === "token_vault",
	};
}

async function drive(input: {
	page: Page;
	callback: ReturnType<typeof startCallback>;
	clientId: string;
	redirect: string;
	password: string;
	tick: boolean;
	orgSlug: string;
	deny?: boolean;
	consentShot?: string;
	orgShot?: string;
}) {
	const state = randomBytes(16).toString("base64url");
	const pkce = pkcePair();
	const pending = input.callback.wait(state);
	void pending.catch(() => undefined);
	await input.page.goto(authorizeUrl({ clientId: input.clientId, redirect: input.redirect, state, challenge: pkce.challenge, method: "S256" }), {
		waitUntil: "domcontentloaded",
	});
	await loginIfNeeded(input.page, input.password);
	let facts = { allow: false, deny: false, skip: false, vaultOptional: false, onlyVault: false };
	let orgShown = false;
	let approvals = 0;
	let orgSubmits = 0;
	const deadline = Date.now() + 75000;
	while (Date.now() < deadline) {
		if (safePath(input.page.url()) === "/callback") break;
		const onConsent = (await input.page.locator('form[action="/consent"]').count()) > 0;
		const onOrg = (await input.page.locator('form[action="/organization"]').count()) > 0;
		if (!onConsent && !onOrg) {
			await sleep(200);
			continue;
		}
		const before = input.page.url();
		if (onConsent) {
			facts = await consentFacts(input.page);
			if (input.deny && approvals === 0) {
				await input.page.locator('button[value="deny"]').click();
				break;
			}
			const box = input.page.locator('input[name="optional_scope"][value="token_vault"]');
			if (await box.count()) {
				if (input.tick) await box.check();
				else await box.uncheck();
			}
			if (input.consentShot && approvals === 0) await scrubAndShoot(input.page, input.consentShot);
			approvals += 1;
			if (approvals > 3) throw new Error("consent screen repeated");
			await Promise.all([
				input.page.waitForURL(url => url.toString() !== before, { timeout: 20000 }),
				input.page.locator('button[value="approve"]').click(),
			]);
			continue;
		}
		orgShown = (await input.page.locator("h1").innerText()).includes("Where are you working");
		const choices = await input.page.locator('input[name="organization"]').evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value));
		if (!choices.includes(input.orgSlug)) throw new Error(`org choice missing count=${choices.length}`);
		if (input.orgShot && orgSubmits === 0) await scrubAndShoot(input.page, input.orgShot);
		await input.page.locator(`input[name="organization"][value="${input.orgSlug}"]`).check();
		orgSubmits += 1;
		if (orgSubmits > 2) throw new Error("org selector repeated");
		await Promise.all([
			input.page.waitForURL(url => url.toString() !== before, { timeout: 20000 }),
			input.page.locator('form[action="/organization"] button.primary').click(),
		]);
	}
	if (safePath(input.page.url()) !== "/callback" && !input.deny) {
		throw new Error(`login flow stopped path=${safePath(input.page.url())} approvals=${approvals} orgs=${orgSubmits}`);
	}
	const hit = await pending;
	if (!hit.code) return { facts, hit, claims: null as TokenClaims | null, orgShown };
	const exchanged = await exchange({ clientId: input.clientId, redirect: input.redirect, code: hit.code, verifier: pkce.verifier });
	if (!exchanged.token) {
		return { facts, hit: { error: exchanged.error || "token_exchange", code: null }, claims: null, orgShown };
	}
	return { facts, hit, claims: claimsOf(exchanged.token), orgShown, token: exchanged.token };
}

async function enableVault(userToken: string, orgId: string) {
	const res = await fetch(`${API}/api/token_vault/settings`, {
		method: "PUT",
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${userToken}`,
			"X-EnvSync-Org-Id": orgId,
		},
		body: JSON.stringify({ enabled: true }),
	});
	const body = await readHttp(res);
	if (body.status === 200) return "api";
	await psql(
		`UPDATE orgs SET metadata = COALESCE(metadata, '{}'::jsonb) || '{"token_vault_enabled": true}'::jsonb WHERE id = '${uuid(orgId, "org")}'`,
	);
	return `sql ${flag(body.json, body.status)}`;
}

async function writeReport() {
	const report = { assertions, notes, screenshots: [`${SHOTS}/consent-unticked.png`, `${SHOTS}/consent-ticked.png`, `${SHOTS}/org-selector.png`] };
	const text = JSON.stringify(report, null, 2);
	if (/eyJ[A-Za-z0-9_-]{8,}|Bearer\s+\S|client_secret|@/.test(text)) {
		throw new Error("report failed the redaction check");
	}
	await Bun.write(`${STATE}/report.json`, text);
}

async function prepareBrowser() {
	let exe = "";
	try {
		exe = chromium.executablePath();
	} catch {
		exe = "";
	}
	if (exe && existsSync(exe)) return;
	phase("playwright-install");
	await run([process.execPath, "x", "playwright", "install", "chromium"], { cwd: ROOT, env: baseProcessEnv() });
}

async function teardown() {
	if (toreDown) return;
	toreDown = true;
	callbackStop?.();
	await browser?.close().catch(() => undefined);
	for (const child of children) child.kill();
	await Promise.all(children.map(child => Promise.race([child.exited, sleep(5000)])));
	await compose(["down", "-v", "--remove-orphans"], true);
}

async function main() {
	phase("overlay");
	const secrets = writeOverlay();
	const browserReady = prepareBrowser();
	phase("compose-down");
	await compose(["down", "-v", "--remove-orphans"], true);
	for (const port of Object.values(PORT)) {
		if (!(await portFree(port))) throw new Error(`port ${port} is in use`);
	}
	await assertOverlayMounted();
	phase("compose-up");
	await compose(["up", "-d", "postgres", "redis", "rustfs", "mailpit", "atrium_db", "openfga_db", "minikms_db"]);
	await waitFor("postgres", async () => (await compose(["exec", "-T", "postgres", "pg_isready", "-U", "postgres"], true)).code === 0);
	await waitFor("redis", async () => (await compose(["exec", "-T", "redis", "redis-cli", "ping"], true)).stdout.includes("PONG"));
	await waitFor("atrium-db", async () => (await compose(["exec", "-T", "atrium_db", "pg_isready", "-U", "atrium"], true)).code === 0);
	await waitFor("minikms-db", async () => (await compose(["exec", "-T", "minikms_db", "pg_isready", "-U", "postgres"], true)).code === 0);
	await waitFor("rustfs", () => tcpOpen(PORT.rustfs));
	await compose(["up", "-d", "openfga_migrate", "minikms_migrate"]);
	await waitExit("openfga_migrate");
	await waitExit("minikms_migrate");
	await compose(["up", "-d", "openfga", "minikms", "atrium"]);
	await waitFor("atrium", () => httpOk(`${ATRIUM_INTERNAL}/health`));
	await waitFor("openfga", () => httpOk(`http://127.0.0.1:${PORT.openfga}/healthz`));
	await waitFor("minikms", () => tcpOpen(PORT.minikms));
	await compose(["up", "-d", "atrium-seed"]);
	await waitExit("atrium-seed");
	phase("openfga");
	const fga = await openfgaInit();
	const platformToken = randomBytes(24).toString("base64url");
	const password = `${randomBytes(18).toString("base64url")}Aa1!`;
	rememberSecret(platformToken);
	rememberSecret(password);
	const env = childEnv({ ...secrets, ...fga, platformToken });
	phase("bucket");
	await ensureBucket(env);
	phase("api");
	const api = startProcess("src/entrypoint.enterprise.ts", env, "api");
	const mcp = startProcess("src/entrypoint.mcp.ts", env, "mcp");
	await waitFor("api-health", async () => {
		if (api.exitCode !== null) throw new Error(`api exited ${api.exitCode}`);
		return healthOk(`${API}/health`);
	}, 240000);
	await waitFor("mcp-health", async () => {
		if (mcp.exitCode !== null) throw new Error(`mcp exited ${mcp.exitCode}`);
		return healthOk(`${MCP}/health`);
	}, 240000);
	phase("discovery");
	const unauth = await mcpCall("/", null, rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "local", version: "0" } }));
	const protectedDoc = await readHttp(await fetch(`${MCP}/.well-known/oauth-protected-resource`));
	const authDoc = await readHttp(await fetch(`${MCP}/.well-known/oauth-authorization-server`));
	const badDiscovery = await readHttp(await fetch(`${MCP}/.well-known/oauth-protected-resource`, { headers: { origin: "https://mcp.example" } }));
	const scopes = protectedDoc.json?.scopes_supported;
	const authScopes = authDoc.json?.scopes_supported;
	const discoveryPass =
		unauth.status === 401 &&
		unauth.json?.code === "AGENT_AUTH_REJECTED" &&
		wwwFlags(unauth.www).metadata &&
		protectedDoc.status === 200 &&
		protectedDoc.json?.resource === AUDIENCE &&
		Array.isArray(protectedDoc.json?.authorization_servers) &&
		(protectedDoc.json.authorization_servers as unknown[]).includes(ISSUER) &&
		Array.isArray(scopes) &&
		scopes.includes("token_vault") &&
		authDoc.status === 200 &&
		authDoc.json?.issuer === ISSUER &&
		typeof authDoc.json?.registration_endpoint === "string" &&
		Array.isArray(authScopes) &&
		authScopes.includes("token_vault") &&
		badDiscovery.status === 200 &&
		badDiscovery.headers.get("access-control-allow-origin") === "*";
	record(1, discoveryPass, `${flag(unauth.json, unauth.status)} protected=${protectedDoc.status} auth=${authDoc.status} registration=${typeof authDoc.json?.registration_endpoint === "string"}`);

	phase("dcr");
	const callback = startCallback();
	const redirect = `http://127.0.0.1:${callback.port}/callback`;
	const rejected = await registerClient(redirect, ["https://example.com/callback"]);
	record(2, rejected.status === 400 && rejected.error === "invalid_redirect_uri", flag({ error: rejected.error }, rejected.status));
	const registered = await registerClient(redirect, [redirect]);
	if (registered.status !== 201 || registered.hasSecret || !registered.clientId) {
		throw new Error(`dcr register ${flag({ error: registered.error }, registered.status)} secret=${registered.hasSecret}`);
	}
	const plain = await fetch(
		authorizeUrl({
			clientId: registered.clientId,
			redirect,
			state: "plain-check",
			challenge: "not-s256",
			method: "plain",
		}),
		{ redirect: "manual" },
	);
	const location = plain.headers.get("location") ?? "";
	let plainError = "";
	let plainDescribed = false;
	if (location) {
		const target = new URL(location, ISSUER);
		plainError = target.searchParams.get("error") ?? "";
		plainDescribed = (target.searchParams.get("error_description") ?? "").toLowerCase().includes("plain");
	}
	record(3, plain.status >= 300 && plain.status < 400 && plainError === "invalid_request" && plainDescribed, `status=${plain.status} error=${plainError || "none"} plain=${plainDescribed}`);

	phase("provision");
	const orgA = await provision(platformToken, {
		mode: "fresh_tenant",
		organization_name: "MCP OAuth A",
		slug: "mcp-oauth-a",
		admin_email: LOCAL_EMAIL,
		admin_full_name: "MCP OAuth",
		plan: "developer",
	});
	await setDirectoryPassword(await managementToken(secrets.managementSecret), orgA.authServiceId, password);
	const mgmt = await managementToken(secrets.managementSecret);
	const orgB = await provision(platformToken, {
		mode: "existing_identity",
		organization_name: "MCP OAuth B",
		membership_user_id: orgA.userId,
		plan: "developer",
	});
	const userToken = await passwordGrant(secrets.seeds["envsync-e2e"], password);
	const vaultA = await enableVault(userToken, orgA.orgId);
	const vaultB = await enableVault(userToken, orgB.orgId);
	note(`vault enable ${vaultA} ${vaultB}`);
	const linkA = await linkRow(orgA.orgId);
	const linkB = await linkRow(orgB.orgId);
	if (linkA.status !== "linked" || linkB.status !== "linked") {
		throw new Error(`links ${linkA.status} ${linkB.status}`);
	}
	const atriumA = await atriumOrg(mgmt, linkA.atriumOrgId);
	const atriumB = await atriumOrg(mgmt, linkB.atriumOrgId);
	const createdOrg = await readHttp(
		await fetch(`${ISSUER}/api/orgs`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${mgmt}` },
			body: JSON.stringify({ name: "Unlinked Lab", slug: "unlinked-lab" }),
		}),
	);
	if (createdOrg.status !== 201) throw new Error(`unlinked org ${flag(createdOrg.json, createdOrg.status)}`);
	const unlinkedId = typeof createdOrg.json?.id === "string" ? createdOrg.json.id : "";
	const unlinkedSlug = typeof createdOrg.json?.slug === "string" ? createdOrg.json.slug : "";
	const added = await readHttp(
		await fetch(`${ISSUER}/api/orgs/${encodeURIComponent(unlinkedId)}/members`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${mgmt}` },
			body: JSON.stringify({ user_id: orgA.authServiceId, role: "member" }),
		}),
	);
	if (added.status !== 201 && added.status !== 200) throw new Error(`unlinked member ${flag(added.json, added.status)}`);
	const seesA = await memberPresent(mgmt, atriumA.id, orgA.authServiceId);
	const seesB = await memberPresent(mgmt, atriumB.id, orgA.authServiceId);
	if (!seesA || !seesB) note(`membership visibility a=${seesA} b=${seesB}`);

	phase("browser");
	await browserReady;
	browser = await chromium.launch({ headless: true });
	const page = await browser.newPage();
	page.setDefaultTimeout(20000);
	const denied = await drive({
		page,
		callback,
		clientId: registered.clientId,
		redirect,
		password,
		tick: false,
		orgSlug: atriumA.slug,
		deny: true,
	});
	record(
		4,
		denied.facts.allow && denied.facts.deny && !denied.facts.skip && denied.facts.vaultOptional && denied.facts.onlyVault && denied.hit.error === "access_denied" && !denied.hit.code,
		`allow=${denied.facts.allow} deny=${denied.facts.deny} skip=${denied.facts.skip} optional=${denied.facts.vaultOptional} boxes=${denied.facts.onlyVault} error=${denied.hit.error ?? "none"} code=${Boolean(denied.hit.code)}`,
	);
	const unticked = await drive({
		page,
		callback,
		clientId: registered.clientId,
		redirect,
		password,
		tick: false,
		orgSlug: atriumA.slug,
		consentShot: `${SHOTS}/consent-unticked.png`,
		orgShot: `${SHOTS}/org-selector.png`,
	});
	const ticked = await drive({
		page,
		callback,
		clientId: registered.clientId,
		redirect,
		password,
		tick: true,
		orgSlug: atriumB.slug,
		consentShot: `${SHOTS}/consent-ticked.png`,
	});
	const untickedToken = "token" in unticked ? unticked.token : "";
	const tickedToken = "token" in ticked ? ticked.token : "";
	record(
		5,
		Boolean(unticked.orgShown && unticked.claims?.orgId === atriumA.id && unticked.claims.audOk && unticked.claims.issOk && ticked.claims?.orgId === atriumB.id),
		`org_page=${Boolean(unticked.orgShown)} aud=${Boolean(unticked.claims?.audOk)} iss=${Boolean(unticked.claims?.issOk)} bound_a=${unticked.claims?.orgId === atriumA.id} bound_b=${ticked.claims?.orgId === atriumB.id}`,
	);
	const hidden = untickedToken ? await mcpCall("/", untickedToken, rpc("tools/list")) : null;
	const hiddenCall = untickedToken ? await mcpCall("/", untickedToken, toolCall("token_vault_list")) : null;
	const shown = tickedToken ? await mcpCall("/", tickedToken, rpc("tools/list")) : null;
	const shownCall = tickedToken ? await mcpCall("/", tickedToken, toolCall("token_vault_list")) : null;
	const hiddenNames = toolNames(hidden?.json ?? null);
	const shownNames = toolNames(shown?.json ?? null);
	const shownText = JSON.stringify(shownCall?.json?.result ?? {});
	record(
		6,
		Boolean(
			hidden &&
				hidden.status === 200 &&
				!hiddenNames.includes("token_vault_list") &&
				hiddenCall?.status === 403 &&
				hiddenCall.json?.code === "TOKEN_VAULT_SCOPE_REQUIRED" &&
				wwwFlags(hiddenCall.www).insufficient &&
				shown &&
				shown.status === 200 &&
				shownNames.includes("token_vault_list") &&
				shownCall?.status === 200 &&
				shownText.includes("items"),
		),
		`without=${hidden ? flag(hiddenCall?.json ?? null, hiddenCall?.status ?? 0) : "no-token"} with=${shown ? flag(shownCall?.json ?? null, shownCall?.status ?? 0) : "no-token"} listed=${shownNames.includes("token_vault_list")}`,
	);
	const cross = untickedToken
		? await mcpCall("/", untickedToken, toolCall("check_access", { org_id: orgB.orgId }), { "X-EnvSync-Org-Id": orgB.orgId })
		: null;
	record(7, cross?.status === 403 && cross.json?.code === "MCP_ORG_FORBIDDEN", cross ? flag(cross.json, cross.status) : "no-token");

	const unlinked = await drive({
		page,
		callback,
		clientId: registered.clientId,
		redirect,
		password,
		tick: false,
		orgSlug: unlinkedSlug,
	});
	const unlinkedToken = "token" in unlinked ? unlinked.token : "";
	const unlinkedCall = unlinkedToken ? await mcpCall("/", unlinkedToken, rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "local", version: "0" } })) : null;
	record(8, unlinked.claims?.orgId === unlinkedId && unlinkedCall?.status === 403 && unlinkedCall.json?.code === "MCP_ORG_UNLINKED", unlinkedCall ? flag(unlinkedCall.json, unlinkedCall.status) : "no-token");

	phase("cors");
	const badOrigin = await mcpCall("/", untickedToken, rpc("tools/list"), { origin: "https://mcp.example" });
	const allowedBare = await mcpCall("/", null, rpc("initialize"), { origin: "http://127.0.0.1:6274" });
	const allowed = untickedToken ? await mcpCall("/", untickedToken, rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "local", version: "0" } }), { origin: "http://127.0.0.1:6274" }) : null;
	record(
		10,
		badOrigin.status === 403 && badOrigin.json?.code === "MCP_ORIGIN_FORBIDDEN" && allowedBare.status === 401 && allowed?.status === 200,
		`bad=${flag(badOrigin.json, badOrigin.status)} allowed_anonymous=${flag(allowedBare.json, allowedBare.status)} allowed=${allowed ? flag(allowed.json, allowed.status) : "no-token"}`,
	);

	phase("agent");
	const basic = Buffer.from(`envsync-agent-dcr:${secrets.seeds["envsync-agent-dcr"]}`).toString("base64");
	const enabled = await readHttp(
		await fetch(`${API}/api/mcp/agent-dcr`, {
			method: "PATCH",
			headers: { "content-type": "application/json", authorization: `Bearer ${userToken}`, "X-EnvSync-Org-Id": orgA.orgId },
			body: JSON.stringify({ enabled: true }),
		}),
	);
	const agentReg = await readHttp(
		await fetch(`${API}/api/mcp/oauth/register`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Basic ${basic}` },
			body: JSON.stringify({ client_name: "Local agent", org_id: orgA.orgId }),
		}),
	);
	const agentClientId = typeof agentReg.json?.client_id === "string" ? agentReg.json.client_id : "";
	const agentSecret = typeof agentReg.json?.client_secret === "string" ? agentReg.json.client_secret : "";
	const agentRow = typeof agentReg.json?.id === "string" ? agentReg.json.id : "";
	const issued = await readHttp(
		await fetch(`${API}/api/mcp/oauth/token`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ grant_type: "client_credentials", client_id: agentClientId, client_secret: agentSecret }),
		}),
	);
	const agentToken = typeof issued.json?.access_token === "string" ? issued.json.access_token : "";
	const approved = agentRow
		? await readHttp(
				await fetch(`${API}/api/mcp/agent-access/${agentRow}/approve`, {
					method: "POST",
					headers: { authorization: `Bearer ${userToken}`, "X-EnvSync-Org-Id": orgA.orgId },
				}),
			)
		: null;
	const agentList = agentToken ? await mcpCall("/", agentToken, rpc("tools/list")) : null;
	const agentListMcp = agentToken ? await mcpCall("/mcp", agentToken, rpc("tools/list")) : null;
	const agentInit = agentToken ? await mcpCall("/", agentToken, rpc("initialize")) : null;
	const agentInitResult = agentInit?.json?.result;
	const agentInitVersion =
		agentInitResult && typeof agentInitResult === "object" && "protocolVersion" in agentInitResult
			? agentInitResult.protocolVersion
			: undefined;
	const agentCheck = agentToken ? await mcpCall("/", agentToken, toolCall("check_access")) : null;
	const agentVault = agentToken ? await mcpCall("/", agentToken, toolCall("token_vault_list")) : null;
	const alias = agentToken ? await mcpCall("/token_vault", agentToken, rpc("tools/list")) : null;
	const agentNames = toolNames(agentList?.json ?? null);
	record(
		11,
		enabled.status === 200 &&
			agentReg.status === 201 &&
			issued.status === 200 &&
			approved?.status === 200 &&
			agentList?.status === 200 &&
			agentListMcp?.status === 200 &&
			agentNames.includes("list_projects") &&
			!agentNames.includes("token_vault_list") &&
			agentInit?.status === 200 &&
			agentInitVersion === "2025-11-25" &&
			agentCheck?.status === 200 &&
			agentVault?.status === 403 &&
			wwwFlags(agentVault?.www ?? "").insufficient &&
			alias?.status === 401 &&
			alias.json?.code === "AUTH_INVALID" &&
			!wwwFlags(alias.www).insufficient,
		`list=${agentList ? flag(agentList.json, agentList.status) : "none"} init=${agentInit ? flag(agentInit.json, agentInit.status) : "none"} alias=${alias ? flag(alias.json, alias.status) : "none"} vault=${agentVault ? flag(agentVault.json, agentVault.status) : "none"}`,
	);

	phase("backfill");
	const before = await counts();
	const dry = await runBackfill(env, false);
	const afterDry = await counts();
	const applied = await runBackfill(env, true);
	const again = await runBackfill(env, true);
	record(
		12,
		dry.code === 0 &&
			!dry.leaked &&
			before === afterDry &&
			applied.code === 0 &&
			!applied.leaked &&
			again.code === 0 &&
			!again.leaked &&
			again.summary?.creates === 0 &&
			again.summary?.updates === 0 &&
			again.summary?.failures === 0,
		`dry=${dry.summary?.line ?? "missing"} apply_exit=${applied.code} rerun=${again.summary?.line ?? "missing"} links_unchanged=${before === afterDry}`,
	);

	phase("member");
	const removed = await psql(
		`WITH updated AS (UPDATE users SET is_active = false WHERE id = '${uuid(orgA.userId, "user")}' RETURNING 1) SELECT count(*) FROM updated`,
	);
	const blocked = untickedToken ? await mcpCall("/", untickedToken, rpc("tools/list")) : null;
	record(9, removed.trim() === "1" && blocked?.status === 403 && blocked.json?.code === "MCP_MEMBER_INACTIVE", blocked ? flag(blocked.json, blocked.status) : "no-token");

	await writeReport();
	const failed = assertions.filter(item => !item.pass).length;
	console.log(`E2E_DONE pass=${assertions.length - failed} fail=${failed}`);
	if (failed > 0) process.exitCode = 1;
}

if (import.meta.main) {
	main()
		.catch(async err => {
			const message = err instanceof Error ? err.message : "e2e failed";
			console.error(redact(message).slice(-2000));
			await sleep(400);
			await tailFile(`${STATE}/api.err`).catch(() => undefined);
			await tailFile(`${STATE}/api.log`).catch(() => undefined);
			await tailFile(`${STATE}/mcp.err`).catch(() => undefined);
			await tailFile(`${STATE}/mcp.log`).catch(() => undefined);
			for (let id = 1; id <= 12; id += 1) record(id, false, evidence(message));
			await writeReport().catch(() => undefined);
			console.log("E2E_FAILED");
			process.exitCode = 1;
		})
		.finally(async () => {
			await teardown();
		});
}
