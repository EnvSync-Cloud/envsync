export type BrokerAuthType = "bearer" | "header" | "basic" | "none";

const USD = /^-?\d{1,7}(?:\.\d{1,4})?$/;

export function usdToUnits(value: string): number | null {
	const trimmed = value.trim();
	if (!USD.test(trimmed)) return null;
	const negative = trimmed.startsWith("-");
	const [whole, frac = ""] = trimmed.replace("-", "").split(".");
	const units = Number(whole) * 10_000 + Number((frac + "0000").slice(0, 4));
	if (!Number.isSafeInteger(units)) return null;
	return negative ? -units : units;
}

export function unitsToUsd(units: number): string {
	const sign = units < 0 ? "-" : "";
	const abs = Math.abs(units);
	const whole = Math.floor(abs / 10_000);
	const frac = String(abs % 10_000).padStart(4, "0");
	return `${sign}${whole}.${frac}`;
}

export function addUsd(values: readonly string[]): string {
	let total = 0;
	for (const value of values) {
		const units = usdToUnits(value);
		if (units === null) continue;
		total += units;
	}
	return unitsToUsd(total);
}

/** Cost in 1/10000 dollar units. Prices are USD per million tokens. */
export function costUnits(
	tokensIn: number,
	tokensOut: number,
	priceInPerMillion: string,
	priceOutPerMillion: string,
): number {
	const inPrice = usdToUnits(priceInPerMillion) ?? 0;
	const outPrice = usdToUnits(priceOutPerMillion) ?? 0;
	return Math.round((tokensIn * inPrice + tokensOut * outPrice) / 1_000_000);
}

export function accessReason(input: {
	decision: "allowed" | "denied";
	authGroup: string;
	providerName: string;
	detail?: string;
}): string {
	if (input.decision === "denied") return input.detail?.trim() || "denied";
	const group = input.authGroup.trim() || "default";
	const provider = input.providerName.trim() || "provider";
	return `${group} → ${provider}`;
}

export function normalizePrice(value: unknown, fallback = "0.0000"): string | null {
	if (value === undefined || value === null || value === "") return unitsToUsd(usdToUnits(fallback) ?? 0);
	const text = typeof value === "number" && Number.isFinite(value) ? value.toFixed(4) : String(value).trim();
	const units = usdToUnits(text);
	if (units === null || units < 0) return null;
	return unitsToUsd(units);
}

export function credentialHint(secret: string): string | null {
	const trimmed = secret.trim();
	if (trimmed.length < 4) return null;
	return trimmed.slice(-4);
}

export function credentialHeaders(input: {
	authType: BrokerAuthType;
	headerName: string | null;
	headerPrefix: string | null;
	secret: string | null;
}): Record<string, string> {
	if (input.authType === "none" || !input.secret) return {};
	if (input.authType === "basic") {
		return { authorization: `Basic ${Buffer.from(input.secret, "utf8").toString("base64")}` };
	}
	const name = (input.headerName || (input.authType === "bearer" ? "authorization" : "x-api-key")).toLowerCase();
	const prefix = input.headerPrefix ?? (input.authType === "bearer" ? "Bearer " : "");
	return { [name]: `${prefix}${input.secret}` };
}

export function buildUpstreamUrl(
	baseUrl: string,
	path: string,
	query?: Record<string, string>,
): { ok: true; url: URL } | { ok: false; error: string } {
	if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.includes("..")) {
		return { ok: false, error: "Path is not allowed" };
	}
	let base: URL;
	try {
		base = new URL(baseUrl);
	} catch {
		return { ok: false, error: "Base URL is invalid" };
	}
	if (base.username || base.password) return { ok: false, error: "Base URL cannot include credentials" };
	if (base.protocol !== "http:" && base.protocol !== "https:") {
		return { ok: false, error: "Base URL must be http or https" };
	}
	const url = new URL(base.origin);
	const basePath = base.pathname.replace(/\/$/, "");
	url.pathname = `${basePath}${path}` || "/";
	if (url.host !== base.host) return { ok: false, error: "Path escapes the service host" };
	if (query) {
		for (const [key, value] of Object.entries(query)) {
			if (!key || key.length > 80 || value.length > 2000) {
				return { ok: false, error: "Query is not allowed" };
			}
			url.searchParams.set(key, value);
		}
	}
	return { ok: true, url };
}

export function methodAllowed(allowed: string, method: string): boolean {
	const set = new Set(allowed.split(",").map(item => item.trim().toUpperCase()).filter(Boolean));
	return set.has(method.toUpperCase());
}

export function modelAllowed(allowed: string, model: string): boolean {
	const list = allowed.split(",").map(item => item.trim()).filter(Boolean);
	if (list.length === 0) return true;
	return list.includes(model);
}

export function stepUpFresh(required: boolean, stepUpUntil: Date | null, now: Date): boolean {
	if (!required) return true;
	return stepUpUntil !== null && stepUpUntil.getTime() > now.getTime();
}

export function scrubSecret(text: string, secret: string | null): string {
	if (!secret) return text;
	return text.split(secret).join("********");
}

export type UsageCall = {
	id: string;
	session_id: string | null;
	created_at: string;
	actor_label: string;
	auth_group: string;
	provider_name: string;
	model: string;
	tokens_in: number;
	tokens_out: number;
	cost_usd: string;
	decision: string;
	reason: string;
	status_code: number | null;
	method: string;
	path: string;
	duration_ms: number;
	kind: string;
};

export type UsageSession = {
	id: string;
	started_at: string;
	ended_at: string;
	actor_label: string;
	auth_group: string;
	provider_name: string;
	models: string[];
	model_count: number;
	requests: number;
	tokens_in: number;
	tokens_out: number;
	cost_usd: string;
	reason: string;
	decision: string;
};

export function groupCallSessions(rows: readonly UsageCall[]): UsageSession[] {
	const groups = new Map<string, UsageCall[]>();
	for (const row of rows) {
		const key = row.session_id || row.id;
		const list = groups.get(key) ?? [];
		list.push(row);
		groups.set(key, list);
	}
	const sessions: UsageSession[] = [];
	for (const [id, group] of groups) {
		const sorted = [...group].sort((a, b) => a.created_at.localeCompare(b.created_at));
		const first = sorted[0];
		const last = sorted[sorted.length - 1];
		if (!first || !last) continue;
		const models = [...new Set(sorted.map(row => row.model).filter(Boolean))];
		const providers = [...new Set(sorted.map(row => row.provider_name).filter(Boolean))];
		const providerName = providers.length <= 1
			? providers[0] ?? ""
			: `${providers[0]} +${providers.length - 1}`;
		sessions.push({
			id,
			started_at: first.created_at,
			ended_at: last.created_at,
			actor_label: last.actor_label || first.actor_label,
			auth_group: last.auth_group || first.auth_group,
			provider_name: providerName,
			models,
			model_count: models.length,
			requests: sorted.length,
			tokens_in: sorted.reduce((sum, row) => sum + row.tokens_in, 0),
			tokens_out: sorted.reduce((sum, row) => sum + row.tokens_out, 0),
			cost_usd: addUsd(sorted.map(row => row.cost_usd)),
			reason: last.reason,
			decision: last.decision,
		});
	}
	return sessions.sort((a, b) => b.ended_at.localeCompare(a.ended_at));
}

export function readModelUsage(body: unknown): { model: string; tokensIn: number; tokensOut: number } {
	if (!body || typeof body !== "object") return { model: "", tokensIn: 0, tokensOut: 0 };
	const record = body as Record<string, unknown>;
	const model = typeof record.model === "string" ? record.model : "";
	const usage = record.usage;
	if (!usage || typeof usage !== "object") return { model, tokensIn: 0, tokensOut: 0 };
	const counts = usage as Record<string, unknown>;
	const asNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0);
	return {
		model,
		tokensIn: asNumber(counts.prompt_tokens) || asNumber(counts.input_tokens),
		tokensOut: asNumber(counts.completion_tokens) || asNumber(counts.output_tokens),
	};
}
