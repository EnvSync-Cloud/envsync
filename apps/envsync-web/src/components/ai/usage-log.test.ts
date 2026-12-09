import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ProviderConnectForm, UsageLogTable, UsageSummary, type UsageLogRow } from "./usage-log";

const sessionRow: UsageLogRow = {
  id: "s1",
  activity: "Oct 8, 2026 4:09 AM → 4:55 AM",
  actor: "Dana Developer",
  authGroup: "Developers",
  provider: "OpenAI Production +1",
  detail: "2 models",
  requests: 3,
  tokensIn: 14279,
  tokensOut: 2810,
  cost: "0.0638",
  reason: "Engineering → Claude & OpenAI",
};

describe("AI usage log", () => {
  test("renders session columns, tokens, cost, and reason", () => {
    const html = renderToStaticMarkup(
      createElement(UsageLogTable, {
        view: "sessions",
        onView: () => {},
        rows: [sessionRow],
      }),
    );
    expect(html).toContain("User / Agent");
    expect(html).toContain("Auth group");
    expect(html).toContain("Dana Developer");
    expect(html).toContain("OpenAI Production +1");
    expect(html).toContain("2 models");
    expect(html).toContain("$0.0638");
    expect(html).toContain("Engineering → Claude &amp; OpenAI");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Sessions");
  });

  test("shows an empty state", () => {
    const html = renderToStaticMarkup(
      createElement(UsageLogTable, { view: "requests", onView: () => {}, rows: [] }),
    );
    expect(html).toContain('data-testid="ai-usage-empty"');
  });

  test("summarizes usage and offers provider connect with step-up", () => {
    const summary = renderToStaticMarkup(
      createElement(UsageSummary, { requests: 3, tokensIn: 14279, tokensOut: 2810, cost: "0.0638" }),
    );
    expect(summary).toContain("14,279");
    expect(summary).toContain("$0.0638");
    const form = renderToStaticMarkup(
      createElement(ProviderConnectForm, { pending: false, error: "", onSubmit: () => {} }),
    );
    expect(form).toContain('data-testid="ai-provider-credential"');
    expect(form).toContain("Require step-up");
    expect(form).not.toContain("sk-");
  });
});
