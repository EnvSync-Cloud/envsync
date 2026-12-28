import { AppError } from "@/libs/errors";
import {
	MiniKmsServerKeyProvider,
	type ServerKeyProvider,
} from "@/services/feature-flags.client";
import {
	isFlagsmithRecord,
	listFlagsmithAdminRows,
	type FlagsmithAdminRequester,
} from "@/services/flagsmith-admin-http";
import type { FlagsmithAdminPaceOptions } from "@/services/flagsmith-admin-pace";

export type FlagsmithAdminClientOptions = FlagsmithAdminPaceOptions & {
	/** Test stand-in for the runtime environment key. Never log this value. */
	environmentKey?: string;
	keyProvider?: ServerKeyProvider;
};

export type FlagsmithServingContext = {
	projectId: number;
	environmentId: number;
	apiKey: string;
};

export async function resolveRuntimeEnvironmentKey(input: {
	environmentKey?: string;
	keyProvider?: ServerKeyProvider;
}): Promise<string | null> {
	if (input.environmentKey?.trim()) return input.environmentKey.trim();
	const provider = input.keyProvider ?? new MiniKmsServerKeyProvider();
	const key = await provider.getKey();
	const trimmed = key?.trim() ?? "";
	return trimmed || null;
}

/**
 * `--apply` must target the same environment the API evaluates.
 * Dry-run may inspect another environment; apply is refused on mismatch
 * or when the runtime key is missing.
 */
export function assertFlagsmithEnvironmentMatchesRuntime(input: {
	selectedKey: string;
	runtimeKey: string | null;
	requireRuntimeMatch: boolean;
}): void {
	if (!input.requireRuntimeMatch) return;
	if (!input.runtimeKey) {
		throw new AppError(
			"Flagsmith apply refused: runtime environment key is not configured.",
			409,
			"FLAGSMITH_ENVIRONMENT_MISMATCH",
		);
	}
	if (input.selectedKey !== input.runtimeKey) {
		throw new AppError(
			"Flagsmith apply refused: selected environment does not match the runtime environment key.",
			409,
			"FLAGSMITH_ENVIRONMENT_MISMATCH",
		);
	}
}

export async function resolveFlagsmithServingContext(input: {
	request: FlagsmithAdminRequester;
	baseUrl: string;
	environmentKey?: string;
	keyProvider?: ServerKeyProvider;
	requireRuntimeMatch?: boolean;
}): Promise<FlagsmithServingContext> {
	const provider = input.keyProvider ?? new MiniKmsServerKeyProvider();
	let runtimeKey: string | null = null;
	try {
		runtimeKey = (await provider.getKey())?.trim() || null;
	} catch {
		runtimeKey = null;
	}
	const selectedKey = input.environmentKey?.trim() || runtimeKey;
	if (!selectedKey) {
		throw new AppError("Flagsmith server key is not configured.", 503, "FLAGSMITH_UNAVAILABLE");
	}
	assertFlagsmithEnvironmentMatchesRuntime({
		selectedKey,
		runtimeKey,
		requireRuntimeMatch: input.requireRuntimeMatch === true,
	});
	return lookupServingEnvironment(input.request, input.baseUrl, selectedKey);
}

async function lookupServingEnvironment(
	request: FlagsmithAdminRequester,
	baseUrl: string,
	key: string,
): Promise<FlagsmithServingContext> {
	try {
		const direct = await request("GET", `/api/v1/environments/${encodeURIComponent(key)}/`);
		const parsed = parseSingleEnvironment(direct, key);
		if (parsed) return parsed;
	} catch {
		// Fall through to a project scan when the by-key resource is missing.
	}

	const projects = await listFlagsmithAdminRows("/api/v1/projects/", { request, baseUrl });
	for (const project of projects) {
		const projectId = typeof project.id === "number" ? project.id : 0;
		if (!projectId) continue;
		const environments = await listFlagsmithAdminRows(`/api/v1/environments/?project=${projectId}`, {
			request,
			baseUrl,
		});
		for (const environment of environments) {
			const parsed = parseEnvironmentRow(environment, key);
			if (parsed) return parsed;
		}
	}
	throw new AppError("Flagsmith runtime environment was not found.", 502, "FLAGSMITH_UNAVAILABLE");
}

function parseSingleEnvironment(payload: unknown, key: string): FlagsmithServingContext | null {
	if (!isFlagsmithRecord(payload) || Array.isArray(payload.results)) return null;
	return parseEnvironmentRow(payload, key);
}

function parseEnvironmentRow(row: Record<string, unknown>, key: string): FlagsmithServingContext | null {
	const apiKey = typeof row.api_key === "string" ? row.api_key : "";
	if (!apiKey || apiKey !== key) return null;
	const environmentId = typeof row.id === "number" ? row.id : 0;
	const projectId = projectIdOf(row);
	if (!environmentId || !projectId) return null;
	return { projectId, environmentId, apiKey };
}

function projectIdOf(row: Record<string, unknown>): number {
	if (typeof row.project === "number") return row.project;
	if (isFlagsmithRecord(row.project) && typeof row.project.id === "number") return row.project.id;
	return 0;
}
