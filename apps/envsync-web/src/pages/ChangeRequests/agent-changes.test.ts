import { describe, expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

mock.module("@envsync-cloud/envsync-ts-sdk", () => ({
  EnvSyncAPISDK: class EnvSyncAPISDK {},
}));

describe("agent change requests", () => {
  test("asks the reviewer for a value before applying into the product vault", async () => {
    const { AgentChangeRequests } = await import("./agent-changes");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(AgentChangeRequests, { canReview: true, enabled: false }),
      ),
    );
    expect(html).toContain('data-testid="agent-change-requests"');
    expect(html).toContain("Agent secret changes");
    expect(html).toContain("product vault");
    expect(html).toContain("No agent changes yet.");
  });
});
