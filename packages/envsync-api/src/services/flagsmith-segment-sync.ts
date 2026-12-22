import { AppError } from "@/libs/errors";
import { config } from "@/utils/env";
import { FlagsmithAdminProvisionClient } from "@/services/flagsmith-admin-provision.client";
import {
	FLAGSMITH_PLAN_SEGMENTS,
	featureKeysForPlanTemplate,
	planSegmentRules,
	segmentDefinitionMatches,
	templateDocumentForPlan,
	type FlagsmithPlanSegment,
} from "@/services/flagsmith-plan-segments";
import { PLAN_IDS, type PlanId } from "@/services/plan.catalog";
import {
	parseFlagsmithSegmentArgs,
	type FlagsmithSegmentSyncOptions,
} from "@/services/flagsmith-segment-sync-args";

export { parseFlagsmithSegmentArgs, type FlagsmithSegmentSyncOptions };

export type FlagsmithSegmentSyncSummary = {
	dry_run: boolean;
	features_created: number;
	features_existing: number;
	segments_created: number;
	segments_updated: number;
	segments_unchanged: number;
	states_created: number;
	states_updated: number;
	states_unchanged: number;
	states_skipped: number;
	failures: number;
};

export type FlagsmithSegmentSyncHooks = {
	sleep?: (ms: number) => Promise<void>;
	client?: FlagsmithAdminProvisionClient;
};

export function emptySegmentSyncSummary(dryRun: boolean): FlagsmithSegmentSyncSummary {
	return {
		dry_run: dryRun,
		features_created: 0,
		features_existing: 0,
		segments_created: 0,
		segments_updated: 0,
		segments_unchanged: 0,
		states_created: 0,
		states_updated: 0,
		states_unchanged: 0,
		states_skipped: 0,
		failures: 0,
	};
}

function defaultSleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise(resolve => setTimeout(resolve, ms));
}

export async function liveProvisionClient(options: {
	delayMs?: number;
	sleep?: (ms: number) => Promise<void>;
} = {}): Promise<FlagsmithAdminProvisionClient> {
	const adminKey = config.FLAGSMITH_ADMIN_API_KEY?.trim() ?? "";
	if (!adminKey) {
		throw new AppError("Flagsmith admin key is not configured.", 503, "FLAGSMITH_UNAVAILABLE");
	}
	return new FlagsmithAdminProvisionClient(adminKey, config.FLAGSMITH_API_URL, {
		delayMs: options.delayMs,
		sleep: options.sleep,
	});
}

export function featureKeysToProvision(): string[] {
	const keys = new Set<string>();
	for (const plan of PLAN_IDS) {
		for (const key of featureKeysForPlanTemplate(plan)) keys.add(key);
	}
	return [...keys].sort();
}

export async function runFlagsmithSegmentSync(
	options: FlagsmithSegmentSyncOptions,
	hooks: FlagsmithSegmentSyncHooks = {},
): Promise<{ summary: FlagsmithSegmentSyncSummary; lines: string[]; exitCode: number }> {
	const summary = emptySegmentSyncSummary(options.dryRun);
	const lines: string[] = [];
	const sleep = hooks.sleep ?? defaultSleep;

	let client = hooks.client;
	if (!client) {
		try {
			client = await liveProvisionClient({ delayMs: options.delayMs, sleep });
		} catch (error) {
			const message = error instanceof Error ? error.message : "Flagsmith admin key is not configured.";
			if (options.dryRun) {
				lines.push(`dry-run: ${message}`);
				lines.push(`would provision features=${featureKeysToProvision().length} segments=${FLAGSMITH_PLAN_SEGMENTS.length}`);
				for (const segment of FLAGSMITH_PLAN_SEGMENTS) {
					lines.push(`would upsert segment ${segment.name} (plan=${segment.plan})`);
				}
				lines.push(formatSegmentSummary(summary));
				return { summary, lines, exitCode: 0 };
			}
			lines.push(message);
			summary.failures += 1;
			lines.push(formatSegmentSummary(summary));
			return { summary, lines, exitCode: 1 };
		}
	}

	try {
		const { projectId, environmentId } = await client.productionContext(!options.dryRun);
		const existingFeatures = new Map((await client.listFeatures(projectId)).map(feature => [feature.name, feature.id]));
		const featuresByName = new Map(existingFeatures);

		for (const name of featureKeysToProvision()) {
			if (existingFeatures.has(name)) {
				summary.features_existing += 1;
				continue;
			}
			if (options.dryRun) {
				summary.features_created += 1;
				lines.push(`would create feature ${name}`);
				continue;
			}
			const created = await client.ensureFeature(projectId, name);
			featuresByName.set(created.name, created.id);
			summary.features_created += 1;
		}

		if (!options.dryRun) {
			const refreshed = await client.listFeatures(projectId);
			for (const feature of refreshed) featuresByName.set(feature.name, feature.id);
		}

		const stateFeatures = new Map(featuresByName);
		if (options.dryRun) {
			let placeholder = -1;
			for (const name of featureKeysToProvision()) {
				if (!stateFeatures.has(name)) stateFeatures.set(name, placeholder--);
			}
		}

		const currentSegments = options.dryRun ? await client.listSegmentRows(projectId) : [];

		for (const segment of FLAGSMITH_PLAN_SEGMENTS as readonly FlagsmithPlanSegment[]) {
			const plan = segment.plan as PlanId;
			const document = templateDocumentForPlan(plan);
			const desired = {
				name: segment.name,
				description: segment.description,
				rules: planSegmentRules(plan),
			};
			if (options.dryRun) {
				const existing = currentSegments.find(row => row.name === segment.name);
				if (!existing || typeof existing.id !== "number") {
					summary.segments_created += 1;
					lines.push(`would create segment ${segment.name} (plan=${plan})`);
					addStateSummary(summary, client.previewMissingSegmentDocument(document, stateFeatures));
					continue;
				}
				if (segmentDefinitionMatches(existing, desired)) {
					summary.segments_unchanged += 1;
					lines.push(`would keep segment ${segment.name} (plan=${plan})`);
				} else {
					summary.segments_updated += 1;
					lines.push(`would update segment ${segment.name} (plan=${plan})`);
				}
				addStateSummary(
					summary,
					await client.previewSegmentDocument({
						environmentId,
						segmentId: existing.id,
						featuresByName: stateFeatures,
						document,
					}),
				);
				continue;
			}

			const result = await client.ensureSegment(projectId, desired);
			if (result.created) summary.segments_created += 1;
			else if (result.updated) summary.segments_updated += 1;
			else summary.segments_unchanged += 1;
			lines.push(
				`${result.created ? "created" : result.updated ? "updated" : "kept"} segment ${segment.name} (plan=${plan})`,
			);

			const states = await client.applySegmentDocument({
				environmentId,
				segmentId: result.segment.id,
				featuresByName,
				document,
			});
			addStateSummary(summary, states);
		}
	} catch (error) {
		summary.failures += 1;
		lines.push(error instanceof Error ? error.message : "Flagsmith segment sync failed.");
	}

	lines.push(formatSegmentSummary(summary));
	return { summary, lines, exitCode: summary.failures > 0 ? 1 : 0 };
}

function addStateSummary(
	summary: FlagsmithSegmentSyncSummary,
	states: { created: number; updated: number; unchanged: number; skipped: number },
) {
	summary.states_created += states.created;
	summary.states_updated += states.updated;
	summary.states_unchanged += states.unchanged;
	summary.states_skipped += states.skipped;
}

export function formatSegmentSummary(summary: FlagsmithSegmentSyncSummary): string {
	return [
		`flagsmith-segments ${summary.dry_run ? "dry-run " : ""}complete:`,
		`features created=${summary.features_created} existing=${summary.features_existing}`,
		`segments created=${summary.segments_created} updated=${summary.segments_updated} unchanged=${summary.segments_unchanged}`,
		`states created=${summary.states_created} updated=${summary.states_updated} unchanged=${summary.states_unchanged} skipped=${summary.states_skipped}`,
		`failures=${summary.failures}`,
	].join(" ");
}
