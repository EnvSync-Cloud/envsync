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

const pageState: { identities: Array<typeof brokerAgent> } = {
  identities: [brokerAgent],
};

mock.module("@/api", () => ({
  sdk: {},
  api: {
    applications: {
      allApplications: () => ({ data: [], isPending: false }),
    },
    agentVault: {
      machineIdentities: () => ({
        data: pageState.identities,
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

import AgentVault, { BROKER_AGENT_COMMAND } from "./index";
import { policyDialogCopy } from "./PolicyEditorDialog";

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

describe.serial("agent vault page", () => {
  test("lists the broker agent and does not offer create, a public key, or a one-time token", () => {
    pageState.identities = [brokerAgent];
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

  test("empty state shows a complete broker command", () => {
    pageState.identities = [];
    const html = renderPage();
    expect(html).toContain('data-testid="agent-vault-empty"');
    expect(html).toContain(BROKER_AGENT_COMMAND.replaceAll("<", "&lt;").replaceAll(">", "&gt;"));
    expect(html).toContain("15 minutes");
    pageState.identities = [brokerAgent];
  });

  test("policy copy allows a broker tree until a policy narrows it", () => {
    const openBroker = policyDialogCopy({
      credential: "dpop",
      accessName: " research-tooling ",
      hasPolicies: false,
    });
    expect(openBroker.description).toContain("research-tooling");
    expect(openBroker.description).toContain("when no policy is set");
    expect(openBroker.empty).toBe("No policies — research-tooling is allowed. A policy narrows that access.");

    const narrowed = policyDialogCopy({
      credential: "dpop",
      accessName: "research-tooling",
      hasPolicies: true,
    });
    expect(narrowed.description).toContain("Policies narrow research-tooling");
    expect(narrowed.empty).toBe(openBroker.empty);

    const unnamed = policyDialogCopy({ credential: "dpop", accessName: "  ", hasPolicies: false });
    expect(unnamed.empty).toBe("No policies — its access tree is allowed. A policy narrows that access.");

    for (const credential of [undefined, "token", "other"]) {
      const tokenCopy = policyDialogCopy({ credential, accessName: "research-tooling", hasPolicies: false });
      expect(tokenCopy.description).toContain("Deny by default");
      expect(tokenCopy.empty).toBe("No policies — everything is denied.");
    }
  });
});
