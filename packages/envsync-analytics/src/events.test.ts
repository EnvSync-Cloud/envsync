import { describe, expect, test } from "bun:test";

import { ANALYTICS_PROPERTY_ALLOWLIST, BROWSER_EVENTS } from "./events";
import { sanitizeAnalyticsProperties } from "./map-audit";

describe("product tour browser events", () => {
	test("are part of the browser event catalog", () => {
		expect(BROWSER_EVENTS).toContain("product_tour_started");
		expect(BROWSER_EVENTS).toContain("product_tour_completed");
		expect(BROWSER_EVENTS).toContain("product_tour_skipped");
	});

	test("carry only step names and counts, never a secret or a value", () => {
		const payload = { name: "projects", count: 3 };
		expect(Object.keys(payload).sort()).toEqual(["count", "name"]);
		for (const key of Object.keys(payload)) {
			expect(ANALYTICS_PROPERTY_ALLOWLIST).toContain(key);
		}
		expect(
			sanitizeAnalyticsProperties({
				...payload,
				secret: "value-sentinel",
				value: "value-sentinel",
			}),
		).toEqual(payload);
	});
});
