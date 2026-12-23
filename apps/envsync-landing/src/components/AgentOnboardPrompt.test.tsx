import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { AGENT_ONBOARD_PROMPT, copyAgentPrompt } from "@/content/agent-onboard-prompt";

import AgentOnboardPrompt from "./AgentOnboardPrompt";

test("renders a compact copy strip instead of a prompt dump", () => {
  const html = renderToStaticMarkup(<AgentOnboardPrompt />);
  expect(html).toContain("id=\"agent-prompt\"");
  expect(html).toContain("Are you a vibe coder?");
  expect(html).toContain("Copy agent prompt");
  expect(html).toContain("flex-wrap items-center justify-between");
  expect(html).not.toContain("<pre");
  expect(html).not.toContain("Onboard with an agent");
  expect(html).not.toContain("Paste this into");
  expect(html).not.toContain(AGENT_ONBOARD_PROMPT.slice(0, 40));
  expect(html).not.toContain("envsyncrc.toml");
  expect(html).not.toContain("Default: skip");
});

test("copy action writes the onboard prompt", async () => {
  let written = "";
  expect(
    await copyAgentPrompt(async (text) => {
      written = text;
    }),
  ).toBe(true);
  expect(written).toBe(AGENT_ONBOARD_PROMPT);
  expect(written).toContain("envsync onboard");
  expect(written).toContain("envsyncrc.toml");
  expect(written).toContain("Default: skip");
  expect(written).not.toContain("envsync sync");
  expect(written).not.toMatch(/doppler|infisical|1password/i);
});
