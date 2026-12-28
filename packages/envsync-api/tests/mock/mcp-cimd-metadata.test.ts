import { describe, expect, test } from "bun:test";

import {
	CIMD_DISPLAY_NAME_LIMIT,
	OAUTH_CLIENT_ID_LIMIT,
	displayInitials,
	isCimdClientId,
	readAtriumClientDocument,
	readOAuthClientMetadata,
	sanitizeClientUri,
	sanitizeDisplayName,
	sanitizeLogoUri,
	sanitizeOAuthClientId,
} from "@/services/mcp/cimd-metadata";

describe("cimd metadata sanitizers", () => {
	test("strips control and bidi characters and caps names at 100", () => {
		expect(sanitizeDisplayName("  Docs\u0007 Bot\u202Eevil ")).toBe("Docs Botevil");
		expect(sanitizeDisplayName("n".repeat(120))?.length).toBe(CIMD_DISPLAY_NAME_LIMIT);
		expect(sanitizeDisplayName("   ")).toBeNull();
		expect(sanitizeDisplayName(12)).toBeNull();
	});

	test("detects CIMD client IDs and rejects other client IDs", () => {
		expect(isCimdClientId("https://mcp-client.example/oauth")).toBe(true);
		expect(isCimdClientId("https://mcp-client.example/.well-known/oauth-client")).toBe(true);
		expect(isCimdClientId("https://mcp-client.example/")).toBe(false);
		expect(isCimdClientId("https://mcp-client.example/foo/../bar")).toBe(false);
		expect(isCimdClientId("https://mcp-client.example/foo/./bar")).toBe(false);
		expect(isCimdClientId("http://mcp-client.example/oauth")).toBe(false);
		expect(isCimdClientId("https://user:pass@mcp-client.example/oauth")).toBe(false);
		expect(isCimdClientId("https://mcp-client.example/oauth#frag")).toBe(false);
		expect(isCimdClientId("envsync-web")).toBe(false);
		expect(isCimdClientId("agent_abc")).toBe(false);
		expect(sanitizeOAuthClientId("https://mcp-client.example/oauth")).toBe(
			"https://mcp-client.example/oauth",
		);
		expect(sanitizeOAuthClientId("n".repeat(OAUTH_CLIENT_ID_LIMIT + 1))).toBeNull();
	});

	test("accepts only HTTPS logos and client websites", () => {
		expect(sanitizeLogoUri("https://mcp-client.example/logo.png")).toBe(
			"https://mcp-client.example/logo.png",
		);
		expect(sanitizeLogoUri("https://mcp-client.example/logo.svg")).toBeNull();
		expect(sanitizeLogoUri("javascript:alert(1)")).toBeNull();
		expect(sanitizeLogoUri("data:image/png;base64,abc")).toBeNull();
		expect(sanitizeLogoUri("vbscript:alert(1)")).toBeNull();
		expect(sanitizeLogoUri("VBScript:MsgBox(1)")).toBeNull();
		expect(sanitizeLogoUri("  vbscript:alert(1)")).toBeNull();
		expect(sanitizeLogoUri("http://mcp-client.example/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://127.0.0.1/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://[::ffff:127.0.0.1]/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://[::ffff:7f00:1]/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://192.168.1.9/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://[::ffff:c0a8:109]/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://10.0.0.8/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://[::ffff:10.0.0.8]/x")).toBeNull();
		expect(sanitizeLogoUri("https://100.64.0.1/logo.png")).toBeNull();
		expect(sanitizeLogoUri("https://localhost/logo.png")).toBeNull();
		expect(sanitizeClientUri("https://mcp-client.example/app")).toBe("https://mcp-client.example/app");
		expect(sanitizeClientUri("https://[::ffff:10.0.0.1]/x")).toBeNull();
		expect(sanitizeClientUri("http://mcp-client.example/app")).toBeNull();
		expect(sanitizeClientUri("vbscript:alert(1)")).toBeNull();
		expect(sanitizeClientUri("VBScript:MsgBox(1)")).toBeNull();
		expect(sanitizeClientUri("  vbscript:alert(1)")).toBeNull();
		expect(displayInitials("Docs Bot")).toBe("DB");
	});

	test("reads JWT claims and Atrium management documents", () => {
		expect(
			readOAuthClientMetadata({
				client_name: "Docs\u202E Bot",
				logo_uri: "https://mcp-client.example/logo.png",
				client_uri: "https://mcp-client.example/",
			}),
		).toEqual({
			clientName: "Docs Bot",
			logoUri: "https://mcp-client.example/logo.png",
			clientUri: "https://mcp-client.example/",
		});
		expect(
			readAtriumClientDocument({
				client_name: "",
				name: "From Management",
				logo_uri: "https://mcp-client.example/logo.webp",
				client_uri: "https://mcp-client.example/app",
				registration_source: "cimd",
			}),
		).toEqual({
			name: "From Management",
			logoUri: "https://mcp-client.example/logo.webp",
			clientUri: "https://mcp-client.example/app",
			isCimd: true,
		});
		expect(readAtriumClientDocument({ registration_source: "dcr" }).isCimd).toBe(false);
		expect(
			readAtriumClientDocument({
				client_id: "https://mcp-client.example/oauth",
				registration_source: "client_id_metadata_document",
			}).isCimd,
		).toBe(true);
		expect(
			readAtriumClientDocument({
				client_id: "https://mcp-client.example/oauth",
			}).isCimd,
		).toBe(true);
	});
});
