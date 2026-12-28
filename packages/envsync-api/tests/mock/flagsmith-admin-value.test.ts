import { describe, expect, test } from "bun:test";

import {
	featureStateValueAsString,
	featureStateValuesEqual,
	toFeatureStateValue,
	toTraitWrite,
	traitValueAsString,
} from "@/services/flagsmith-admin-value";

describe("toFeatureStateValue", () => {
	test("encodes a string as Flagsmith 2.299 unicode", () => {
		expect(toFeatureStateValue("plus")).toEqual({
			type: "unicode",
			string_value: "plus",
			integer_value: null,
			boolean_value: null,
		});
	});

	test("encodes null and empty as empty unicode", () => {
		expect(toFeatureStateValue(null)).toEqual({
			type: "unicode",
			string_value: "",
			integer_value: null,
			boolean_value: null,
		});
		expect(toFeatureStateValue("")).toEqual(toFeatureStateValue(null));
	});
});

describe("featureStateValueAsString", () => {
	test("reads a nested 2.299 unicode object", () => {
		expect(
			featureStateValueAsString({
				type: "unicode",
				string_value: "100",
				integer_value: null,
				boolean_value: null,
			}),
		).toBe("100");
	});

	test("reads nested int and bool objects", () => {
		expect(featureStateValueAsString({ type: "int", integer_value: 30, string_value: null })).toBe(
			"30",
		);
		expect(
			featureStateValueAsString({ type: "bool", boolean_value: true, string_value: null }),
		).toBe("true");
	});

	test("reads legacy scalars", () => {
		expect(featureStateValueAsString("100")).toBe("100");
		expect(featureStateValueAsString(30)).toBe("30");
		expect(featureStateValueAsString(true)).toBe("true");
	});

	test("empty unicode and null compare equal to a catalog null", () => {
		expect(featureStateValueAsString({ type: "unicode", string_value: "" })).toBeNull();
		expect(featureStateValueAsString("")).toBeNull();
		expect(featureStateValueAsString(null)).toBeNull();
		expect(featureStateValuesEqual({ type: "unicode", string_value: "" }, null)).toBe(true);
		expect(featureStateValuesEqual("100", "100")).toBe(true);
		expect(featureStateValuesEqual({ type: "int", integer_value: 100 }, "100")).toBe(true);
	});

	test("does not stringify a nested object to [object Object]", () => {
		const nested = {
			type: "unicode",
			string_value: "100",
			integer_value: null,
			boolean_value: null,
		};
		expect(String(nested)).toBe("[object Object]");
		expect(featureStateValueAsString(nested)).toBe("100");
		expect(featureStateValuesEqual(nested, "100")).toBe(true);
	});
});

describe("toTraitWrite / traitValueAsString", () => {
	test("writes typed unicode fields instead of scalar trait_value", () => {
		expect(toTraitWrite("plan", "plus")).toEqual({
			trait_key: "plan",
			value_type: "unicode",
			string_value: "plus",
			integer_value: null,
			boolean_value: null,
			float_value: null,
		});
		expect(toTraitWrite("plan", "plus")).not.toHaveProperty("trait_value");
	});

	test("reads 2.299 typed trait rows and legacy scalar trait_value", () => {
		expect(
			traitValueAsString({
				trait_key: "plan",
				value_type: "unicode",
				string_value: "enterprise",
				integer_value: null,
				boolean_value: null,
			}),
		).toBe("enterprise");
		expect(traitValueAsString({ trait_key: "plan", trait_value: "plus" })).toBe("plus");
		expect(traitValueAsString({ trait_key: "org_id", value_type: "unicode" })).toBeNull();
	});
});
