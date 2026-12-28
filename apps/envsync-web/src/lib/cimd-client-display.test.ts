import { describe, expect, test } from "bun:test";

import {
  displayInitials,
  isCimdClientId,
  sanitizeClientUri,
  sanitizeDisplayName,
  sanitizeLogoUri,
} from "./cimd-client-display";

describe("cimd client display sanitizers", () => {
  test("strips control and bidi characters and caps names at 100", () => {
    expect(sanitizeDisplayName("  Docs\u0007 Bot\u202Eevil ")).toBe("Docs Botevil");
    expect(sanitizeDisplayName("n".repeat(120))).toBe("n".repeat(100));
    expect(sanitizeDisplayName("<script>alert(1)</script>")).toBe("<script>alert(1)</script>");
    expect(sanitizeDisplayName("   ")).toBe("");
  });

  test("treats HTTPS document URLs as CIMD client IDs", () => {
    expect(isCimdClientId("https://mcp-client.example/oauth")).toBe(true);
    expect(isCimdClientId("https://mcp-client.example/.well-known/oauth-client")).toBe(true);
    expect(isCimdClientId("https://mcp-client.example/")).toBe(false);
    expect(isCimdClientId("https://mcp-client.example/foo/../bar")).toBe(false);
    expect(isCimdClientId("http://mcp-client.example/oauth")).toBe(false);
    expect(isCimdClientId("envsync-web")).toBe(false);
    expect(isCimdClientId("https://user:pass@mcp-client.example/oauth")).toBe(false);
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
    expect(sanitizeLogoUri("https://10.0.0.8/logo.png")).toBeNull();
    expect(sanitizeLogoUri("https://[::ffff:10.0.0.8]/x")).toBeNull();
    expect(sanitizeLogoUri("https://100.64.0.1/logo.png")).toBeNull();
    expect(sanitizeClientUri("https://mcp-client.example/app")).toBe("https://mcp-client.example/app");
    expect(sanitizeClientUri("http://mcp-client.example/app")).toBeNull();
    expect(sanitizeClientUri("vbscript:alert(1)")).toBeNull();
    expect(sanitizeClientUri("VBScript:MsgBox(1)")).toBeNull();
    expect(sanitizeClientUri("  vbscript:alert(1)")).toBeNull();
    expect(displayInitials("Docs Bot")).toBe("DB");
    expect(displayInitials("openai")).toBe("OP");
  });
});
