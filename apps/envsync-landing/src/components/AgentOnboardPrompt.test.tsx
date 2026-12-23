import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { AGENT_ONBOARD_PROMPT } from "@/content/agent-onboard-prompt";

import AgentOnboardPrompt from "./AgentOnboardPrompt";

test("renders the copyable prompt and llms.txt link", () => {
  const html = renderToStaticMarkup(<AgentOnboardPrompt />);
  expect(html).toContain("id=\"agent-prompt\"");
  expect(html).toContain("Onboard with an agent");
  expect(html).toContain("Copy agent prompt");
  expect(html).toContain('href="/llms.txt"');
  expect(html).toContain("llms.txt");
  expect(html).toContain("envsync onboard");
  expect(html).toContain("envsyncrc.toml");
  expect(html).toContain(AGENT_ONBOARD_PROMPT.slice(0, 40));
  expect(html).toContain("Default: skip");
  expect(html).not.toContain("envsync sync");
  expect(html).not.toMatch(/doppler|infisical|1password/i);
});
