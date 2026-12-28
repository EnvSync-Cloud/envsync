import { describe, expect, test } from "bun:test";

import { parseConnectorLogoUrl } from "@/helpers/connector-logo";

describe("parseConnectorLogoUrl", () => {
	test("treats missing and blank values as a cleared logo", () => {
		expect(parseConnectorLogoUrl(undefined)).toBeNull();
		expect(parseConnectorLogoUrl(null)).toBeNull();
		expect(parseConnectorLogoUrl("")).toBeNull();
		expect(parseConnectorLogoUrl("   ")).toBeNull();
	});

	test("accepts bundled connector SVG paths", () => {
		expect(parseConnectorLogoUrl("/logos/connectors/github.svg")).toBe("/logos/connectors/github.svg");
		expect(parseConnectorLogoUrl("/logos/connectors/open-router.svg")).toBe("/logos/connectors/open-router.svg");
	});

	test("accepts https URLs without credentials", () => {
		expect(parseConnectorLogoUrl("https://cdn.example.com/logo.svg")).toBe("https://cdn.example.com/logo.svg");
	});

	test("rejects http, credentials, and dangerous schemes", () => {
		const invalid = [
			"http://cdn.example.com/logo.svg",
			"https://user:pass@cdn.example.com/logo.svg",
			"javascript:alert(1)",
			"data:image/svg+xml,<svg></svg>",
			"blob:https://example.com/1",
			"file:///etc/passwd",
			"vbscript:msgbox(1)",
			"//cdn.example.com/logo.svg",
			"/logos/connectors/github.svg\\evil",
			"/logos/connectors/GITHUB.svg",
			"/logos/connectors/github.png",
			"/logos/other/github.svg",
			"javascript%3Aalert(1)",
			"https://example.com/logo.svg with space",
		];
		for (const value of invalid) {
			expect(() => parseConnectorLogoUrl(value)).toThrow();
		}
	});

	test("rejects encoded scheme smuggling", () => {
		expect(() => parseConnectorLogoUrl("java%09script:alert(1)")).toThrow();
		expect(() => parseConnectorLogoUrl("%6Aavascript:alert(1)")).toThrow();
		expect(() => parseConnectorLogoUrl("https%3A%2F%2Fuser%3Apass%40evil.example/x")).toThrow();
	});

	test("keeps encoded URL delimiters and literal plus in the path", () => {
		expect(parseConnectorLogoUrl("https://cdn.example.com/logo%3Fv2.svg")).toBe(
			"https://cdn.example.com/logo%3Fv2.svg",
		);
		expect(parseConnectorLogoUrl("https://cdn.example.com/logo%23v2.svg")).toBe(
			"https://cdn.example.com/logo%23v2.svg",
		);
		expect(parseConnectorLogoUrl("https://cdn.example.com/logo%26v2.svg")).toBe(
			"https://cdn.example.com/logo%26v2.svg",
		);
		expect(parseConnectorLogoUrl("https://cdn.example.com/foo+bar.svg")).toBe(
			"https://cdn.example.com/foo+bar.svg",
		);
	});
});
