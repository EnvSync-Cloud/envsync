import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { HANDOVERS } from "@/content/handover";
import { INTEGRATION_DETAIL, INTEGRATION_HEADING, SECRET_SYNC_PROVIDERS } from "@/content/integrations";
import { COMPARISON } from "@/content/pricing";
import { USE_CASES } from "@/content/use-cases";

const choice = (id: "model-spend" | "production-changes", title: string) => {
  const item = USE_CASES[id].choices.find((row) => row.title === title);
  if (!item) throw new Error(`missing choice ${title}`);
  return item.text;
};

const know = (id: "model-spend" | "coding-agents", title: string) => {
  const item = USE_CASES[id].know.find((row) => row.title === title);
  if (!item) throw new Error(`missing know ${title}`);
  return item.text;
};

test("model spend describes streaming, the local proxy, and optional prompt capture", () => {
  const backend = know("model-spend", "For your product’s backend");
  expect(backend).toContain("stream: true");
  expect(backend).toContain("envsync model up");
  expect(backend.toLowerCase()).not.toContain("arrive whole");

  const kept = choice("model-spend", "What isn’t kept");
  expect(kept).toContain("organization policy");
  expect(kept).toContain("redacted");
  expect(kept).toContain("prompt_capture_retention_days");
  expect(kept).not.toContain("aren’t stored");
});

test("production changes limit step-up to agent deletes and vault changes", () => {
  const text = choice("production-changes", "When to double-check");
  expect(text).toContain("agent or MCP delete");
  expect(text).toContain("vault change");
  expect(text).not.toContain("Before something is deleted");
});

test("the command handover does not claim printed values are scrubbed", () => {
  const step = HANDOVERS.command.steps[3];
  expect(step.ours).toBe("Passes that output through, as the command printed it.");
  expect(step.note).not.toContain("cleaned");
  expect(`${step.agent} ${step.note} ${step.ours}`).not.toContain("Hides the value");
  expect(step.agent).not.toContain("********");
});

test("non-proxy broker warning stays in place", () => {
  expect(know("coding-agents", "The proxy matters")).toBe(
    "Without --proxy, the broker puts the values in the agent’s environment, where it can read them.",
  );
});

test("Plus+ integrations are not described as excluding cloud key stores", () => {
  const row = COMPARISON.flatMap((group) => group.rows).find((item) => item.name === "Integrations");
  expect(row?.note).toBeUndefined();
  expect(JSON.stringify(COMPARISON)).not.toContain("key stores in AWS");
});

test("integration counts name 28 sync providers plus webhooks and log forwarding", () => {
  expect(SECRET_SYNC_PROVIDERS).toBe(28);
  expect(INTEGRATION_HEADING).toBe("28 secret sync providers");
  expect(INTEGRATION_DETAIL).toBe("Plus Slack and Discord webhooks, and log forwarding.");

  const readme = readFileSync(resolve(import.meta.dir, "../../../../README.md"), "utf8");
  expect(readme).toContain("28 providers");
  expect(readme).toContain("Slack and Discord webhooks and log forwarding");
  expect(readme).not.toContain("38 integrations");

  const llms = readFileSync(resolve(import.meta.dir, "../../public/llms.txt"), "utf8");
  expect(llms).toContain("https://docs.envsync.cloud/envsync/self-hosting/overview");
  expect(llms).not.toContain("https://docs.envsync.cloud/self-hosting)");
});
