import { AppError } from "@/libs/errors";
import { assertSafeFlagsmithBaseUrl } from "@/services/feature-flags.client";
import type { EntitlementDocument } from "@/services/hosted-entitlement";
import {
	segmentDefinitionMatches,
	type FlagsmithSegmentRule,
} from "@/services/flagsmith-plan-segments";
import {
	createFlagsmithAdminPacer,
	type FlagsmithAdminPaceOptions,
} from "@/services/flagsmith-admin-pace";

type FeatureRow = { id?: number; name?: string; type?: string };
type EnvironmentRow = { id?: number; name?: string; api_key?: string };
type ProjectRow = { id?: number; name?: string };
type SegmentRow = { id?: number; name?: string; description?: string; rules?: unknown };
type FeatureSegmentRow = { id?: number; feature?: number; segment?: number; environment?: number; priority?: number };
type FeatureStateRow = {
	id?: number;
	feature?: number;
	enabled?: boolean;
	feature_state_value?: unknown;
	feature_segment?: number | { id?: number; segment?: number } | null;
	environment?: number;
};

export type ProvisionedSegment = {
	id: number;
	name: string;
};

export type ProvisionedFeature = {
	id: number;
	name: string;
};

/**
 * Flagsmith admin API used to keep plan segments and their feature states in
 * sync with `plan.catalog`. The environment key never appears in logs.
 */
export class FlagsmithAdminProvisionClient {
	constructor(adminKey: string, baseUrl: string, options: FlagsmithAdminPaceOptions = {}) {
		this.adminKey = adminKey;
		this.baseUrl = assertSafeFlagsmithBaseUrl(baseUrl);
		this.pace = createFlagsmithAdminPacer(options);
	}

	private readonly adminKey: string;
	private readonly baseUrl: string;
	private readonly pace: () => Promise<void>;

	async productionContext(): Promise<{ projectId: number; environmentId: number; apiKey: string }> {
		const projects = (await this.listRows("/api/v1/projects/")) as ProjectRow[];
		const projectId = typeof projects[0]?.id === "number" ? projects[0].id : 1;
		const environments = (await this.listRows(`/api/v1/environments/?project=${projectId}`)) as EnvironmentRow[];
		const production = environments.find(row => row.name === "Production") ?? environments[0];
		const environmentId = typeof production?.id === "number" ? production.id : 0;
		const apiKey = typeof production?.api_key === "string" ? production.api_key : "";
		if (!environmentId || !apiKey) {
			throw new AppError("Flagsmith Production environment is missing.", 502, "FLAGSMITH_UNAVAILABLE");
		}
		return { projectId, environmentId, apiKey };
	}

	async listFeatures(projectId: number): Promise<ProvisionedFeature[]> {
		const rows = (await this.listRows(`/api/v1/projects/${projectId}/features/`)) as FeatureRow[];
		const features: ProvisionedFeature[] = [];
		for (const row of rows) {
			if (typeof row.id === "number" && typeof row.name === "string") {
				features.push({ id: row.id, name: row.name });
			}
		}
		return features;
	}

	async ensureFeature(projectId: number, name: string): Promise<ProvisionedFeature> {
		const existing = (await this.listFeatures(projectId)).find(feature => feature.name === name);
		if (existing) return existing;
		const created = (await this.request("POST", `/api/v1/projects/${projectId}/features/`, {
			name,
			type: "STANDARD",
			default_enabled: false,
		})) as FeatureRow;
		if (typeof created.id !== "number") {
			throw new AppError("Flagsmith did not store the feature.", 502, "FLAGSMITH_UNAVAILABLE");
		}
		return { id: created.id, name };
	}

	async listSegmentRows(projectId: number): Promise<SegmentRow[]> {
		return (await this.listRows(projectSegmentsPath(projectId))) as SegmentRow[];
	}

	async listSegments(projectId: number): Promise<ProvisionedSegment[]> {
		const segments: ProvisionedSegment[] = [];
		for (const row of await this.listSegmentRows(projectId)) {
			if (typeof row.id === "number" && typeof row.name === "string") {
				segments.push({ id: row.id, name: row.name });
			}
		}
		return segments;
	}

	async ensureSegment(
		projectId: number,
		input: { name: string; description: string; rules: FlagsmithSegmentRule[] },
	): Promise<{ segment: ProvisionedSegment; created: boolean; updated: boolean }> {
		const existing = (await this.listSegmentRows(projectId)).find(row => row.name === input.name);
		if (typeof existing?.id === "number") {
			if (segmentDefinitionMatches(existing, input)) {
				return { segment: { id: existing.id, name: input.name }, created: false, updated: false };
			}
			await this.request("PATCH", projectSegmentsPath(projectId, existing.id), {
				name: input.name,
				description: input.description,
				project: projectId,
				rules: input.rules,
			});
			return { segment: { id: existing.id, name: input.name }, created: false, updated: true };
		}
		const created = (await this.request("POST", projectSegmentsPath(projectId), {
			name: input.name,
			description: input.description,
			project: projectId,
			rules: input.rules,
		})) as SegmentRow;
		if (typeof created.id !== "number") {
			throw new AppError("Flagsmith did not store the segment.", 502, "FLAGSMITH_UNAVAILABLE");
		}
		return { segment: { id: created.id, name: input.name }, created: true, updated: false };
	}

	async ensureSegmentFeatureState(input: {
		environmentId: number;
		featureId: number;
		segmentId: number;
		enabled: boolean;
		value: string | null;
	}): Promise<"created" | "updated" | "unchanged"> {
		const featureSegment = await this.ensureFeatureSegment(input);
		const current = await this.featureStateForSegment(input.environmentId, input.featureId, featureSegment.id);
		const result = classifyFeatureState(current, input.enabled, input.value);
		if (result === "unchanged") return "unchanged";
		if (current?.id && result === "updated") {
			await this.request("PATCH", `/api/v1/features/featurestates/${current.id}/`, {
				enabled: input.enabled,
				feature_state_value: input.value,
			});
			return "updated";
		}
		await this.request("POST", "/api/v1/features/featurestates/", {
			feature: input.featureId,
			enabled: input.enabled,
			feature_state_value: input.value,
			feature_segment: featureSegment.id,
			environment: input.environmentId,
		});
		return "created";
	}

	async applySegmentDocument(input: {
		environmentId: number;
		segmentId: number;
		featuresByName: Map<string, number>;
		document: EntitlementDocument;
	}): Promise<{ created: number; updated: number; unchanged: number; skipped: number }> {
		const summary = emptyStateSummary();
		for (const [name, flag] of Object.entries(input.document.flags)) {
			const featureId = input.featuresByName.get(name);
			if (!featureId) {
				summary.skipped += 1;
				continue;
			}
			const result = await this.ensureSegmentFeatureState({
				environmentId: input.environmentId,
				featureId,
				segmentId: input.segmentId,
				enabled: flag.enabled,
				value: flag.value,
			});
			summary[result] += 1;
		}
		return summary;
	}

	previewMissingSegmentDocument(
		document: EntitlementDocument,
		featuresByName: Map<string, number>,
	): { created: number; updated: number; unchanged: number; skipped: number } {
		const summary = emptyStateSummary();
		for (const name of Object.keys(document.flags)) {
			const featureId = featuresByName.get(name);
			if (!featureId) summary.skipped += 1;
			else summary.created += 1;
		}
		return summary;
	}

	async previewSegmentDocument(input: {
		environmentId: number;
		segmentId: number;
		featuresByName: Map<string, number>;
		document: EntitlementDocument;
	}): Promise<{ created: number; updated: number; unchanged: number; skipped: number }> {
		const summary = emptyStateSummary();
		for (const [name, flag] of Object.entries(input.document.flags)) {
			const featureId = input.featuresByName.get(name);
			if (!featureId) {
				summary.skipped += 1;
				continue;
			}
			if (featureId < 0) {
				summary.created += 1;
				continue;
			}
			const featureSegment = await this.findFeatureSegment({
				environmentId: input.environmentId,
				featureId,
				segmentId: input.segmentId,
			});
			const current = featureSegment
				? await this.featureStateForSegment(input.environmentId, featureId, featureSegment.id)
				: undefined;
			summary[classifyFeatureState(current, flag.enabled, flag.value)] += 1;
		}
		return summary;
	}

	private async findFeatureSegment(input: {
		environmentId: number;
		featureId: number;
		segmentId: number;
	}): Promise<{ id: number } | null> {
		const rows = (await this.listRows(
			`/api/v1/features/feature-segments/?environment=${input.environmentId}&feature=${input.featureId}`,
		)) as FeatureSegmentRow[];
		const existing = rows.find(row => row.segment === input.segmentId);
		if (typeof existing?.id === "number") return { id: existing.id };
		return null;
	}

	private async ensureFeatureSegment(input: {
		environmentId: number;
		featureId: number;
		segmentId: number;
	}): Promise<{ id: number }> {
		const existing = await this.findFeatureSegment(input);
		if (existing) return existing;
		const created = (await this.request("POST", "/api/v1/features/feature-segments/", {
			feature: input.featureId,
			segment: input.segmentId,
			environment: input.environmentId,
			priority: 0,
		})) as FeatureSegmentRow;
		if (typeof created.id !== "number") {
			throw new AppError("Flagsmith did not store the feature segment.", 502, "FLAGSMITH_UNAVAILABLE");
		}
		return { id: created.id };
	}

	private async featureStateForSegment(
		environmentId: number,
		featureId: number,
		featureSegmentId: number,
	): Promise<FeatureStateRow | undefined> {
		const states = (await this.listRows(
			`/api/v1/features/featurestates/?environment=${environmentId}&feature=${featureId}`,
		)) as FeatureStateRow[];
		return states.find(row => featureSegmentIdOf(row) === featureSegmentId);
	}

	private async listRows(path: string): Promise<Array<Record<string, unknown>>> {
		const rows: Array<Record<string, unknown>> = [];
		let next: string | null = path;
		while (next) {
			const payload = await this.request("GET", next);
			if (Array.isArray(payload)) {
				rows.push(...payload.filter(isRecord));
				next = null;
				continue;
			}
			if (isRecord(payload) && Array.isArray(payload.results)) {
				rows.push(...payload.results.filter(isRecord));
				next = typeof payload.next === "string" ? pathFromUrl(payload.next, this.baseUrl) : null;
				continue;
			}
			next = null;
		}
		return rows;
	}

	private async request(method: string, path: string, body?: unknown): Promise<unknown> {
		await this.pace();
		let response: Response;
		try {
			response = await fetch(`${this.baseUrl}${path}`, {
				method,
				headers: {
					Authorization: `Api-Key ${this.adminKey}`,
					Accept: "application/json",
					...(body === undefined ? {} : { "Content-Type": "application/json" }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
				redirect: "error",
				signal: AbortSignal.timeout(5000),
			});
		} catch {
			throw new AppError("Flagsmith is unreachable.", 503, "FLAGSMITH_UNAVAILABLE");
		}
		if (!response.ok) {
			throw new AppError(`Flagsmith returned ${response.status}.`, 502, "FLAGSMITH_UNAVAILABLE");
		}
		if (response.status === 204) return null;
		try {
			return await response.json();
		} catch {
			return null;
		}
	}
}

function projectSegmentsPath(projectId: number, segmentId?: number): string {
	const base = `/api/v1/projects/${projectId}/segments/`;
	return segmentId === undefined ? base : `${base}${segmentId}/`;
}

function emptyStateSummary(): { created: number; updated: number; unchanged: number; skipped: number } {
	return { created: 0, updated: 0, unchanged: 0, skipped: 0 };
}

function classifyFeatureState(
	current: FeatureStateRow | undefined,
	enabled: boolean,
	value: string | null,
): "created" | "updated" | "unchanged" {
	if (!current?.id) return "created";
	const currentValue = current.feature_state_value == null ? null : String(current.feature_state_value);
	if (current.enabled === enabled && currentValue === value) return "unchanged";
	return "updated";
}

function featureSegmentIdOf(row: FeatureStateRow): number | null {
	if (typeof row.feature_segment === "number") return row.feature_segment;
	if (row.feature_segment && typeof row.feature_segment === "object" && typeof row.feature_segment.id === "number") {
		return row.feature_segment.id;
	}
	return null;
}

function pathFromUrl(next: string, baseUrl: string): string | null {
	try {
		const parsed = new URL(next, baseUrl);
		return `${parsed.pathname}${parsed.search}`;
	} catch {
		return next.startsWith("/") ? next : null;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
