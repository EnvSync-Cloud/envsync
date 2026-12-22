/**
 * Flagsmith 2.299 admin serializers for feature states and identity traits.
 *
 * Segment writes (`/api/v1/features/featurestates/`) use
 * `WritableNestedFeatureStateSerializer`: `feature_state_value` is a nested
 * `{ type, string_value, integer_value, boolean_value }` object. A scalar
 * string is rejected (`expected a dictionary, but got str`).
 *
 * Identity trait writes (`.../identities/{id}/traits/`) use `TraitSerializer`:
 * `trait_value` is not a writable field. The stored value is `value_type` plus
 * `string_value` / `integer_value` / `boolean_value` / `float_value`.
 *
 * Reads still mix nested objects (writable nested serializer) and scalars
 * (SerializerMethodField on identity feature-state list). Decode both so
 * idempotent compare does not treat `{ type, string_value }` as `[object Object]`.
 */

export type FlagsmithValueType = "unicode" | "int" | "bool";

export type FlagsmithFeatureStateValue = {
	type: FlagsmithValueType;
	string_value: string | null;
	integer_value: number | null;
	boolean_value: boolean | null;
};

export type FlagsmithTraitWrite = {
	trait_key: string;
	value_type: "unicode" | "int" | "bool" | "float";
	string_value: string | null;
	integer_value: number | null;
	boolean_value: boolean | null;
	float_value: number | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

function emptyFeatureStateValue(): FlagsmithFeatureStateValue {
	return { type: "unicode", string_value: "", integer_value: null, boolean_value: null };
}

/** Nested payload Flagsmith 2.299 expects on segment and identity feature-state writes. */
export function toFeatureStateValue(value: string | null): FlagsmithFeatureStateValue {
	if (value == null || value === "") return emptyFeatureStateValue();
	return { type: "unicode", string_value: value, integer_value: null, boolean_value: null };
}

function typedFieldAsString(row: Record<string, unknown>, type: unknown): string | null {
	if (type === "int" || type === "integer") {
		if (typeof row.integer_value === "number") return String(row.integer_value);
		if (typeof row.integer_value === "string" && row.integer_value !== "") return row.integer_value;
	}
	if (type === "bool" || type === "boolean") {
		if (typeof row.boolean_value === "boolean") return String(row.boolean_value);
	}
	if (type === "float") {
		if (typeof row.float_value === "number") return String(row.float_value);
		if (typeof row.float_value === "string" && row.float_value !== "") return row.float_value;
	}
	if (typeof row.string_value === "string") {
		return row.string_value === "" ? null : row.string_value;
	}
	if (typeof row.integer_value === "number") return String(row.integer_value);
	if (typeof row.boolean_value === "boolean") return String(row.boolean_value);
	if (typeof row.float_value === "number") return String(row.float_value);
	return null;
}

/**
 * Comparable string for a Flagsmith feature-state value. Nested 2.299 objects
 * and legacy scalars both decode. Empty unicode is `null` so it matches a
 * catalog `value: null`.
 */
export function featureStateValueAsString(raw: unknown): string | null {
	if (raw == null) return null;
	if (typeof raw === "string") return raw === "" ? null : raw;
	if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
	if (!isRecord(raw)) return null;
	return typedFieldAsString(raw, raw.type);
}

export function featureStateValuesEqual(current: unknown, desired: string | null): boolean {
	const left = featureStateValueAsString(current);
	const right = desired == null || desired === "" ? null : desired;
	return left === right;
}

/** Typed admin trait body. Scalar `trait_value` is ignored on Flagsmith 2.299. */
export function toTraitWrite(key: string, value: string): FlagsmithTraitWrite {
	return {
		trait_key: key,
		value_type: "unicode",
		string_value: value,
		integer_value: null,
		boolean_value: null,
		float_value: null,
	};
}

/** Reads `trait_value` (SDK / older admin) or typed 2.299 fields. */
export function traitValueAsString(row: Record<string, unknown>): string | null {
	if (typeof row.trait_value === "string") return row.trait_value;
	if (typeof row.trait_value === "number" || typeof row.trait_value === "boolean") {
		return String(row.trait_value);
	}
	return typedFieldAsString(row, row.value_type);
}
