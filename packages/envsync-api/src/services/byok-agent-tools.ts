import { NotFoundError } from "@/libs/errors";
import { AppService } from "@/services/app.service";
import { assertMemberVaultScope, isVaultScopeDenied } from "@/services/vault-scope.service";

/**
 * Read-only project tools for one agent turn.
 *
 * The model may ask for list_projects or get_project. Every other name,
 * including create_project and delete_project, stops here. This module never
 * calls AppService.createApp or AppService.deleteApp. Cards carry the project
 * name, id, and environment names only.
 */

export type ByokToolProject = {
	id: string;
	name: string;
	environments: string[];
};

export type ByokToolCard = {
	id: string;
	name: string;
	status: "running" | "complete" | "error";
	code: string | null;
	project: ByokToolProject | null;
	projects: ByokToolProject[] | null;
};

export type ByokToolDelta = {
	index: number;
	id: string;
	name: string;
	arguments: string;
};

const ALLOWED_TOOLS = new Set(["list_projects", "get_project"]);
const MAX_TOOL_NAME = 64;
const MAX_TOOL_ARGS = 8_000;

export const READ_ONLY_TOOLS = [
	{
		type: "function",
		function: {
			name: "list_projects",
			description: "List projects in this organization. Returns the name, id, and environment names. No secret values.",
			parameters: {
				type: "object",
				properties: {},
				additionalProperties: false,
			},
		},
	},
	{
		type: "function",
		function: {
			name: "get_project",
			description: "Read one project in this organization. Returns the name, id, and environment names. No secret values.",
			parameters: {
				type: "object",
				properties: {
					project_id: { type: "string", description: "Project id in this organization." },
				},
				required: ["project_id"],
				additionalProperties: false,
			},
		},
	},
] as const;

function emptyCard(id: string, name: string, status: ByokToolCard["status"], code: string | null): ByokToolCard {
	return {
		id,
		name,
		status,
		code,
		project: null,
		projects: null,
	};
}

function clip(value: string, max: number): string {
	return value.length > max ? value.slice(0, max) : value;
}

/** Remove the gateway key. An empty secret is not a needle. */
function redact(value: string, secret: string): string {
	if (secret.length === 0 || value.length === 0 || !value.includes(secret)) return value;
	return value.split(secret).join("");
}

/**
 * Provider tool-call id and name are untrusted and can echo the bearer token.
 * Scrub before the card is emitted or stored. A field that is only the key
 * becomes the fallback so the card still has a label.
 */
function toolIdentity(id: string, name: string, secret: string, fallbackId = "tool"): { id: string; name: string } {
	const cleanId = redact(id, secret).trim() || redact(fallbackId, secret).trim() || "tool";
	const cleanName = redact(name, secret).trim().slice(0, MAX_TOOL_NAME) || "tool";
	return { id: cleanId, name: cleanName };
}

export function toolDeltasOf(payload: unknown): ByokToolDelta[] {
	if (!payload || typeof payload !== "object") return [];
	const choices = (payload as { choices?: unknown }).choices;
	if (!Array.isArray(choices)) return [];
	const deltas: ByokToolDelta[] = [];
	for (const choice of choices) {
		if (!choice || typeof choice !== "object") continue;
		const row = choice as {
			delta?: { tool_calls?: unknown };
			message?: { tool_calls?: unknown };
		};
		const calls = row.delta?.tool_calls ?? row.message?.tool_calls;
		if (!Array.isArray(calls)) continue;
		calls.forEach((call, fallbackIndex) => {
			if (!call || typeof call !== "object") return;
			const item = call as {
				index?: unknown;
				id?: unknown;
				function?: { name?: unknown; arguments?: unknown };
			};
			const index = typeof item.index === "number" && item.index >= 0 ? item.index : fallbackIndex;
			const id = typeof item.id === "string" ? item.id : "";
			const name = typeof item.function?.name === "string" ? item.function.name : "";
			const args = typeof item.function?.arguments === "string" ? item.function.arguments : "";
			if (!id && !name && !args) return;
			deltas.push({ index, id, name, arguments: args });
		});
	}
	return deltas;
}

export function absorbToolDeltas(
	pending: Map<number, { id: string; name: string; arguments: string }>,
	deltas: ByokToolDelta[],
	secret = "",
): void {
	for (const delta of deltas) {
		const current = pending.get(delta.index) ?? { id: "", name: "", arguments: "" };
		// Redact before the length cap. A clipped prefix of the key would otherwise survive.
		if (delta.id) current.id = clip(redact(delta.id, secret), 80);
		if (delta.name) current.name = clip(redact(delta.name, secret), MAX_TOOL_NAME);
		if (delta.arguments && current.arguments.length < MAX_TOOL_ARGS) {
			current.arguments = clip(current.arguments + delta.arguments, MAX_TOOL_ARGS);
		}
		pending.set(delta.index, current);
	}
}

export function runningToolCard(id: string, name: string, secret = "", fallbackId = "tool"): ByokToolCard {
	const identity = toolIdentity(id, name, secret, fallbackId);
	return emptyCard(identity.id, identity.name, "running", null);
}

function environmentNames(rows: Array<{ name?: string | null }>): string[] {
	const names: string[] = [];
	for (const row of rows) {
		if (typeof row.name !== "string") continue;
		const name = row.name.trim();
		if (!name) continue;
		names.push(clip(name, 200));
	}
	return names;
}

function projectCard(id: string, name: string, environments: string[]): ByokToolProject {
	return { id, name, environments };
}

/**
 * Environment names are vault metadata. Project id and name already appear on
 * the org catalog. A member without vault scope still sees those, with no
 * environment names.
 */
async function environmentsForMember(userId: string, orgId: string, appId: string): Promise<string[]> {
	try {
		await assertMemberVaultScope(userId, orgId, appId);
	} catch (error) {
		if (isVaultScopeDenied(error) || error instanceof NotFoundError) return [];
		throw error;
	}
	const envs = await AppService.getAppEnvTypes({ app_id: appId });
	return environmentNames(envs);
}

/** Org catalog. Secret columns on the app row are not copied. */
async function listProjectCards(orgId: string, userId: string): Promise<ByokToolProject[]> {
	const apps = await AppService.getAllApps(orgId);
	const cards: ByokToolProject[] = [];
	for (const app of apps) {
		if (app.org_id !== orgId) continue;
		cards.push(projectCard(app.id, app.name, await environmentsForMember(userId, orgId, app.id)));
	}
	cards.sort((left, right) => left.name.localeCompare(right.name));
	return cards;
}

function projectIdFromArguments(raw: string): string {
	const text = raw.trim();
	if (!text) return "";
	try {
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "";
		const row = parsed as Record<string, unknown>;
		const value = row.project_id ?? row.id ?? row.app_id;
		return typeof value === "string" ? value.trim() : "";
	} catch {
		return "";
	}
}

/**
 * getApp loads the row. assertMemberVaultScope rejects another org and a
 * member without vault access. The card is built only after both succeed.
 */
async function readProjectCard(userId: string, orgId: string, projectId: string): Promise<ByokToolProject | null> {
	if (!projectId) return null;
	let loaded: { id: string; name: string; org_id: string } | null = null;
	try {
		const app = await AppService.getApp({ id: projectId });
		loaded = { id: app.id, name: app.name, org_id: app.org_id };
	} catch {
		loaded = null;
	}
	let allowed = false;
	try {
		await assertMemberVaultScope(userId, orgId, projectId);
		allowed = true;
	} catch {
		allowed = false;
	}
	if (!allowed || !loaded || loaded.org_id !== orgId) return null;
	const envs = await AppService.getAppEnvTypes({ app_id: loaded.id });
	return projectCard(loaded.id, loaded.name, environmentNames(envs));
}

function scrubCard(card: ByokToolCard, secret: string): ByokToolCard {
	const identity = toolIdentity(card.id, card.name, secret);
	const safe = { ...card, id: identity.id, name: identity.name };
	if (secret.length === 0) return safe;
	try {
		if (!JSON.stringify(safe).includes(secret)) return safe;
	} catch {
		return emptyCard(identity.id, identity.name, "error", "tool_error");
	}
	return emptyCard(identity.id, identity.name, "error", "tool_error");
}

export async function runReadOnlyTool(input: {
	orgId: string;
	userId: string;
	id: string;
	name: string;
	arguments: string;
	secret: string;
	/** When set, list_projects returns only this project and get_project uses it as the default. */
	pinnedProjectId?: string | null;
}): Promise<ByokToolCard> {
	const identity = toolIdentity(input.id, input.name, input.secret);
	const { id, name } = identity;
	if (!ALLOWED_TOOLS.has(name)) {
		return scrubCard(emptyCard(id, name, "error", "tool_not_allowed"), input.secret);
	}
	const pinned = typeof input.pinnedProjectId === "string" ? input.pinnedProjectId.trim() : "";
	try {
		if (name === "list_projects") {
			const projects = await listProjectCards(input.orgId, input.userId);
			const scoped = pinned ? projects.filter(project => project.id === pinned) : projects;
			return scrubCard({ ...emptyCard(id, name, "complete", null), projects: scoped }, input.secret);
		}
		const requested = projectIdFromArguments(input.arguments) || pinned;
		const project = await readProjectCard(input.userId, input.orgId, requested);
		if (!project) return scrubCard(emptyCard(id, name, "error", "tool_error"), input.secret);
		return scrubCard({ ...emptyCard(id, name, "complete", null), project }, input.secret);
	} catch {
		return scrubCard(emptyCard(id, name, "error", "tool_error"), input.secret);
	}
}

function copyProject(value: unknown): ByokToolProject | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const row = value as Record<string, unknown>;
	if (typeof row.id !== "string" || typeof row.name !== "string") return null;
	const environments = Array.isArray(row.environments)
		? row.environments.flatMap(item => (typeof item === "string" && item.trim() ? [item] : []))
		: [];
	return projectCard(row.id, row.name, environments);
}

function copyCard(value: unknown): ByokToolCard | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	const row = value as Record<string, unknown>;
	if (typeof row.id !== "string" || typeof row.name !== "string") return null;
	const status = row.status === "running" || row.status === "error" || row.status === "complete"
		? row.status
		: "complete";
	const projects = Array.isArray(row.projects)
		? row.projects.flatMap(item => {
			const project = copyProject(item);
			return project ? [project] : [];
		})
		: null;
	return {
		id: row.id,
		name: row.name,
		status,
		code: typeof row.code === "string" ? row.code : null,
		project: copyProject(row.project),
		projects: projects && projects.length > 0 ? projects : null,
	};
}

/** One card stays an object. Several cards stay an array. Unknown keys are dropped. */
export function publicToolCall(cards: ByokToolCard[] | null): ByokToolCard | ByokToolCard[] | null {
	if (!cards || cards.length === 0) return null;
	const clean = cards.flatMap(card => {
		const copied = copyCard(card);
		return copied ? [copied] : [];
	});
	if (clean.length === 0) return null;
	return clean.length === 1 ? clean[0]! : clean;
}

export function publicToolCallFromStored(value: unknown): ByokToolCard | ByokToolCard[] | null {
	let parsed = value;
	if (typeof value === "string") {
		try {
			parsed = JSON.parse(value) as unknown;
		} catch {
			return null;
		}
	}
	if (Array.isArray(parsed)) return publicToolCall(parsed.flatMap(item => {
		const card = copyCard(item);
		return card ? [card] : [];
	}));
	const card = copyCard(parsed);
	return card ? publicToolCall([card]) : null;
}
