import { expect, test } from "bun:test";
import { join } from "node:path";

import { AGENT_ONBOARD_PROMPT, copyAgentPrompt } from "./agent-onboard-prompt";

test("prompt covers the onboard path and forbids MCP secret values", () => {
  expect(AGENT_ONBOARD_PROMPT).toContain("envsync onboard --json");
  expect(AGENT_ONBOARD_PROMPT).toContain(
    "Do NOT inspect CLI source code, onboard.go, --help, or browser tabs.",
  );
  expect(AGENT_ONBOARD_PROMPT).toContain(
    "Do NOT re-prompt the user to confirm when they finish in the browser.",
  );
  expect(AGENT_ONBOARD_PROMPT).toContain("session_started");
  expect(AGENT_ONBOARD_PROMPT).toContain(
    "Opening EnvSync in your browser — finish email OTP and org setup there; I'll continue automatically.",
  );
  expect(AGENT_ONBOARD_PROMPT).toContain("https://mcp.envsync.cloud/mcp");
  expect(AGENT_ONBOARD_PROMPT).toContain("envsyncrc.toml");
  expect(AGENT_ONBOARD_PROMPT).toContain("app_name");
  expect(AGENT_ONBOARD_PROMPT).toContain("env_type_name");
  expect(AGENT_ONBOARD_PROMPT).toContain("If any is a secret, like a password, token or key, do not push.");
  expect(AGENT_ONBOARD_PROMPT).toContain("--enable-secret");
  expect(AGENT_ONBOARD_PROMPT).toContain("OAuth 2.1 + DCR + PKCE");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("envsync onboard --no-wait");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("envsync onboard complete");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("envsync sync");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("~/.envsyncrc.toml");
  expect(AGENT_ONBOARD_PROMPT).toContain("Default: skip");
  expect(AGENT_ONBOARD_PROMPT).toContain("https://cli.envsync.cloud/install.sh");
  // An unknown command prints the banner and exits 0, so it cannot detect a missing CLI.
  expect(AGENT_ONBOARD_PROMPT).toContain("`envsync --version` fails");
  expect(AGENT_ONBOARD_PROMPT).not.toContain("envsync version");
  expect(AGENT_ONBOARD_PROMPT).toContain("list_providers");
  expect(AGENT_ONBOARD_PROMPT).toContain("Never send provider tokens through MCP");
  expect(AGENT_ONBOARD_PROMPT).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);
});

test("copy helper writes the prompt and reports failure", async () => {
  let written = "";
  expect(
    await copyAgentPrompt(async (text) => {
      written = text;
    }),
  ).toBe(true);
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
  expect(text).toContain("session_started");
  expect(text).toContain("X-EnvSync-Onboard-Poll");
  expect(text).toContain("https://mcp.envsync.cloud/mcp");
  expect(text).not.toContain("envsync onboard --no-wait");
  expect(text).not.toContain("envsync onboard complete");
  expect(text).toContain("envsyncrc.toml");
  expect(text).toContain("MCP_SECRET_VALUE_FORBIDDEN");
  expect(text).toContain("Run it only when `.env` holds no secrets.");
  expect(text).toContain("{os.UserConfigDir}/envsync/config.json");
  expect(text).not.toContain("envsync sync");
  expect(text).not.toContain("~/.envsyncrc.toml");
  expect(text).toContain("https://cli.envsync.cloud/install.sh");
  expect(text).toContain("list_providers");
  expect(text).toContain("Default: skip");
  expect(text).not.toMatch(/doppler|infisical|hashicorp|1password|onepassword/i);
});
