import { AppError } from "@/libs/errors";
import {
	assertSafeFlagsmithBaseUrl,
	type ServerKeyProvider,
} from "@/services/feature-flags.client";
import {
	exceptionsAgainstPlan,
	grantFromTrait,
	type EntitlementDocument,
} from "@/services/hosted-entitlement";
import { parsePlanId } from "@/services/plan.catalog";
import {
	resolveFlagsmithServingContext,
	type FlagsmithAdminClientOptions,
	type FlagsmithServingContext,
} from "@/services/flagsmith-admin-context";
import { listFlagsmithAdminRows } from "@/services/flagsmith-admin-http";
import { createFlagsmithAdminPacer } from "@/services/flagsmith-admin-pace";
import {
	featureStateValueAsString,
	toFeatureStateValue,
	toTraitWrite,
	traitValueAsString,
} from "@/services/flagsmith-admin-value";

type FeatureRow = { id?: number; name?: string };
type IdentityRow = { id?: number; identifier?: string };
type FeatureStateRow = {
	id?: number;
	feature?: number;
	enabled?: boolean;
	feature_state_value?: unknown;
};

/**
 * Writes an organisation identity with the Flagsmith master key.
 * The environment key appears in request URLs and is never logged.
 */
export class FlagsmithAdminEntitlementClient {
	constructor(adminKey: string, baseUrl: string, options: FlagsmithAdminClientOptions = {}) {
		this.adminKey = adminKey;
		this.baseUrl = assertSafeFlagsmithBaseUrl(baseUrl);
		this.pace = createFlagsmithAdminPacer(options);
		this.environmentKey = options.environmentKey;
		this.keyProvider = options.keyProvider;
	}

	private readonly adminKey: string;
	private readonly baseUrl: string;
	private readonly pace: () => Promise<void>;
	private readonly environmentKey?: string;
	private readonly keyProvider?: ServerKeyProvider;
	private cachedServing: FlagsmithServingContext | null = null;

	async read(orgId: string): Promise<EntitlementDocument | null> {
		const snapshot = await this.snapshot(orgId);
		return snapshot?.document ?? null;
	}

	/** Identity document plus stored traits. Missing identity is `null`. */
	async snapshot(
		orgId: string,
	): Promise<{ document: EntitlementDocument; traits: Record<string, string> } | null> {
		const { apiKey } = await this.servingContext();
		const identity = await this.findIdentity(apiKey, orgId);
		if (!identity?.id) return null;
		const traits = await this.traitsMap(apiKey, identity.id);
		const plan = parsePlanId(traits.plan, "developer");
		const overrides = await this.overrideDocument(apiKey, identity.id);
		return { document: grantFromTrait(plan, overrides), traits };
	}

	async write(
		orgId: string,
		document: EntitlementDocument,
		extraTraits: Record<string, string> = {},
	): Promise<void> {
		const { apiKey, environmentId } = await this.servingContext();
		const features = await this.featureNames();
		const exceptions = exceptionsAgainstPlan(document);
		const missing = Object.keys(exceptions.flags)
			.filter(name => !features.byName.has(name))
			.sort();
		if (missing.length > 0) {
			throw new AppError(
				`Flagsmith project is missing required features: ${missing.join(", ")}.`,
				502,
				"FLAGSMITH_UNAVAILABLE",
			);
		}
		let identity = await this.findIdentity(apiKey, orgId);
		if (!identity?.id) {
			identity = await this.createIdentity(apiKey, orgId);
		}
		if (!identity.id) {
			throw new AppError(
				"Flagsmith did not store the organisation identity.",
				502,
				"FLAGSMITH_UNAVAILABLE",
			);
		}
		const plan = parsePlanId(document.flags.plan?.value ?? undefined, "developer");
		const traits: Record<string, string> = {
			...extraTraits,
			org_id: orgId,
			plan,
		};
		for (const [key, value] of Object.entries(traits)) {
			if (!key || value == null) continue;
			await this.upsertTrait(apiKey, identity.id, key, value);
		}
		const existing = await this.featureStates(apiKey, identity.id);
		const keep = new Set(Object.keys(exceptions.flags));
		for (const state of existing) {
			const name = features.byId.get(state.feature ?? -1);
			if (!name || keep.has(name) || !state.id) continue;
			await this.request(
				"DELETE",
				`/api/v1/environments/${encodeURIComponent(apiKey)}/identities/${identity.id}/featurestates/${state.id}/`,
			);
		}
		const byFeature = new Map<number, FeatureStateRow>();
		for (const state of existing) {
			const name = features.byId.get(state.feature ?? -1);
			if (name && keep.has(name) && typeof state.feature === "number")
				byFeature.set(state.feature, state);
		}
		for (const [name, flag] of Object.entries(exceptions.flags)) {
			const featureId = features.byName.get(name);
			if (!featureId) {
				throw new AppError(
					`Flagsmith project is missing required features: ${name}.`,
					502,
					"FLAGSMITH_UNAVAILABLE",
				);
			}
			const current = byFeature.get(featureId);
			const feature_state_value = toFeatureStateValue(flag.value);
			if (current?.id) {
				await this.request("PATCH", `/api/v1/features/featurestates/${current.id}/`, {
					enabled: flag.enabled,
					feature_state_value,
					environment: environmentId,
				});
			} else {
				await this.request("POST", "/api/v1/features/featurestates/", {
					feature: featureId,
					enabled: flag.enabled,
					feature_state_value,
					environment: environmentId,
					identity: identity.id,
				});
			}
		}
	}

	/** Removes the serving-environment identity for this organisation. Missing is success. */
	async remove(orgId: string): Promise<void> {
		const { apiKey } = await this.servingContext();
		const identity = await this.findIdentity(apiKey, orgId);
		if (!identity?.id) return;
		await this.request(
			"DELETE",
			`/api/v1/environments/${encodeURIComponent(apiKey)}/identities/${identity.id}/`,
		);
	}

	async servingContext(requireRuntimeMatch = false): Promise<FlagsmithServingContext> {
		if (this.cachedServing && !requireRuntimeMatch) return this.cachedServing;
		const serving = await resolveFlagsmithServingContext({
			request: (method, path, body) => this.request(method, path, body),
			baseUrl: this.baseUrl,
			environmentKey: this.environmentKey,
			keyProvider: this.keyProvider,
			requireRuntimeMatch,
		});
		this.cachedServing = serving;
		return serving;
	}

	private async featureNames(): Promise<{
		byName: Map<string, number>;
		byId: Map<number, string>;
	}> {
		const { projectId } = await this.servingContext();
		const rows = (await this.listRows(`/api/v1/projects/${projectId}/features/`)) as FeatureRow[];
		const byName = new Map<string, number>();
		const byId = new Map<number, string>();
		for (const row of rows) {
			if (typeof row.id === "number" && typeof row.name === "string") {
				byName.set(row.name, row.id);
				byId.set(row.id, row.name);
			}
		}
		return { byName, byId };
	}

	private listRows(path: string): Promise<Array<Record<string, unknown>>> {
		return listFlagsmithAdminRows(path, {
			request: (method, next) => this.request(method, next),
			baseUrl: this.baseUrl,
		});
	}

	private async findIdentity(apiKey: string, orgId: string): Promise<IdentityRow | null> {
		const payload = await this.request(
			"GET",
			`/api/v1/environments/${encodeURIComponent(apiKey)}/identities/?identifier=${encodeURIComponent(orgId)}`,
		);
		const match = (rowsOf(payload) as IdentityRow[]).find(row => row.identifier === orgId);
		return match ?? null;
	}

	private async createIdentity(apiKey: string, orgId: string): Promise<IdentityRow> {
		const created = await this.request(
			"POST",
			`/api/v1/environments/${encodeURIComponent(apiKey)}/identities/`,
			{ identifier: orgId },
		);
		return created as IdentityRow;
	}

	private async overrideDocument(apiKey: string, identityId: number): Promise<EntitlementDocument> {
		const features = await this.featureNames();
		const flags: EntitlementDocument["flags"] = {};
		for (const state of await this.featureStates(apiKey, identityId)) {
			const name = features.byId.get(state.feature ?? -1);
			if (!name) continue;
			flags[name] = {
				enabled: state.enabled === true,
				value: featureStateValueAsString(state.feature_state_value),
			};
		}
		return { flags };
	}

	private async traitsMap(apiKey: string, identityId: number): Promise<Record<string, string>> {
		const payload = await this.request(
			"GET",
			`/api/v1/environments/${encodeURIComponent(apiKey)}/identities/${identityId}/traits/`,
		);
		const traits: Record<string, string> = {};
		for (const row of rowsOf(payload)) {
			if (typeof row.trait_key !== "string") continue;
			const value = traitValueAsString(row);
			if (value != null) traits[row.trait_key] = value;
		}
		return traits;
	}

	private async upsertTrait(
		apiKey: string,
		identityId: number,
		key: string,
		value: string,
	): Promise<void> {
		const path = `/api/v1/environments/${encodeURIComponent(apiKey)}/identities/${identityId}/traits/`;
		const payload = await this.request("GET", path);
		const existing = rowsOf(payload).find(row => row.trait_key === key);
		const body = toTraitWrite(key, value);
		if (typeof existing?.id === "number") {
			await this.request("PUT", `${path}${existing.id}/`, body);
			return;
		}
		await this.request("POST", path, body);
	}

	private async featureStates(apiKey: string, identityId: number): Promise<FeatureStateRow[]> {
		const payload = await this.request(
			"GET",
			`/api/v1/environments/${encodeURIComponent(apiKey)}/identities/${identityId}/featurestates/`,
		);
		return rowsOf(payload) as FeatureStateRow[];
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
			throw new AppError("Flagsmith returned an unreadable body.", 502, "FLAGSMITH_UNAVAILABLE");
		}
	}
}

function rowsOf(payload: unknown): Array<Record<string, unknown>> {
	if (Array.isArray(payload)) return payload.filter(isRecord);
	if (isRecord(payload) && Array.isArray(payload.results)) {
		return payload.results.filter(isRecord);
	}
	throw new AppError("Flagsmith returned an unreadable payload.", 502, "FLAGSMITH_UNAVAILABLE");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
