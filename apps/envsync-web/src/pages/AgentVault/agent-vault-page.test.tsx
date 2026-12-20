import { describe, expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

mock.module("@envsync-cloud/envsync-ts-sdk", () => {
  const cache = new Map<string, unknown>();
  return new Proxy(
    { __esModule: true },
    {
      get(target, prop) {
        if (typeof prop === "string" && prop in target) return (target as Record<string, unknown>)[prop];
        if (typeof prop !== "string") return undefined;
        let value = cache.get(prop);
        if (!value) {
          value = class MockSdkExport {
            constructor(..._args: unknown[]) {}
          };
          cache.set(prop, value);
        }
        return value;
      },
    },
  );
});

mock.module("@/contexts/auth", () => ({
  useAuthContext: () => ({ isLoading: false, isAuthenticated: true }),
}));

const brokerAgent = {
  id: "agent-1",
  name: "CLI",
  kind: "agent" as const,
  client_id: "client-1",
  device_key_hint: "abcd1234",
  credential: "dpop" as const,
  access_name: "research-tooling",
  token_expires_at: "2026-12-20T08:15:00.000Z",
  token_lifetime_seconds: 900,
  status: "active" as const,
  revoked_at: null,
  revoked_by: null,
  created_by: "user-1",
  created_at: "2026-12-20T08:00:00.000Z",
  updated_at: "2026-12-20T08:00:00.000Z",
};

mock.module("@/api", () => ({
  sdk: {},
  api: {
    applications: {
      allApplications: () => ({ data: [], isPending: false }),
    },
    agentVault: {
      machineIdentities: () => ({
        data: [brokerAgent],
        isPending: false,
        error: null,
        refetch: () => undefined,
      }),
      machineIdentityAudit: () => ({
        data: [],
        isPending: false,
        refetch: () => undefined,
      }),
      machineIdentityPolicies: () => ({
        data: [],
        isPending: false,
        refetch: () => undefined,
      }),
      revokeMachineIdentity: () => ({ mutate: () => undefined, isPending: false }),
      upsertMachinePolicy: () => ({ mutate: () => undefined, isPending: false }),
      deleteMachinePolicy: () => ({ mutate: () => undefined, isPending: false }),
    },
  },
}));

import AgentVault from "./index";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, null, createElement(AgentVault)),
    ),
  );
}

describe("agent vault page", () => {
  test("lists the broker agent and does not offer create, a public key, or a one-time token", () => {
    const html = renderPage();
    expect(html).toContain("CLI");
    expect(html).toContain("research-tooling");
    expect(html).toContain("abcd1234");
    expect(html).toContain("Policies");
    expect(html).toContain("Revoke");
    expect(html).not.toContain("Create identity");
    expect(html).not.toContain("create-machine-identity");
    expect(html).not.toContain("Device public key");
    expect(html).not.toContain("revealed-machine-token");
    expect(html).not.toContain("Rotate");
  });
});
