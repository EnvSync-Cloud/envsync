import { expect, test } from "bun:test";
import { join } from "node:path";

import { AGENT_ONBOARD_PROMPT, copyAgentPrompt } from "./agent-onboard-prompt";

test("prompt covers the onboard path and forbids MCP secret values", () => {
  expect(AGENT_ONBOARD_PROMPT).toContain("envsync onboard --json");
  expect(AGENT_ONBOARD_PROMPT).toContain("envsync onboard --no-wait --json");
  expect(AGENT_ONBOARD_PROMPT).toContain("envsync onboard complete");
  expect(AGENT_ONBOARD_PROMPT).toContain("https://mcp.envsync.cloud");
  expect(AGENT_ONBOARD_PROMPT).toContain("envsyncrc.toml");
  expect(AGENT_ONBOARD_PROMPT).toContain("app_name");
  expect(AGENT_ONBOARD_PROMPT).toContain("env_type_name");
  expect(AGENT_ONBOARD_PROMPT).toContain("envsync push");
  expect(AGENT_ONBOARD_PROMPT).toContain("OAuth 2.1 + DCR + PKCE");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("envsync sync");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("~/.envsyncrc.toml");
  expect(AGENT_ONBOARD_PROMPT).toContain("Default: skip");
  expect(AGENT_ONBOARD_PROMPT).toContain("https://cli.envsync.cloud/install.sh");
  expect(AGENT_ONBOARD_PROMPT).toContain("list_providers");
  expect(AGENT_ONBOARD_PROMPT).toContain("Never send provider tokens through MCP");
  expect(AGENT_ONBOARD_PROMPT).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);
});

test("copy helper writes the prompt and reports failure", async () => {
  let written = "";
  expect(await copyAgentPrompt(async (text) => {
    written = text;
  })).toBe(true);
  expect(written).toBe(AGENT_ONBOARD_PROMPT);

  expect(
    await copyAgentPrompt(async () => {
      throw new Error("denied");
    }),
  ).toBe(false);
});

test("llms.txt is machine-readable and has no stale commands", async () => {
  const text = await Bun.file(join(import.meta.dir, "../../public/llms.txt")).text();
  expect(text.startsWith("# EnvSync\n")).toBe(true);
  expect(text).toContain("Base URL: https://envsync.cloud/");
  expect(text).toContain("envsync onboard --json");
  expect(text).toContain("envsync onboard --no-wait --json");
  expect(text).toContain("envsync onboard complete");
  expect(text).toContain("https://mcp.envsync.cloud");
  expect(text).toContain("envsyncrc.toml");
  expect(text).toContain("MCP_SECRET_VALUE_FORBIDDEN");
  expect(text).toContain("envsync push");
  expect(text).toContain("{os.UserConfigDir}/envsync/config.json");
  expect(text).not.toContain("envsync sync");
  expect(text).not.toContain("~/.envsyncrc.toml");
  expect(text).toContain("https://cli.envsync.cloud/install.sh");
  expect(text).toContain("list_providers");
  expect(text).toContain("Default: skip");
  expect(text).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);
});
