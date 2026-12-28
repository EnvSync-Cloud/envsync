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

const researchGroup = {
  id: "group-1",
  name: "Research Group",
  step_up_required: false,
  app_id: null,
  env_type_id: null,
  live_broker_count: 1,
  integrations: [{ id: "int-1", name: "Firecrawl", kind: "header" as const, host: "api.firecrawl.dev", header_name: "Authorization", header_prefix: "Bearer ", query_param: null, env_name: "FIRECRAWL_API_KEY", path_prefix: null, logo_url: null, status: "active" }],
};

const codingGroup = {
  id: "group-2",
  name: "Coding Agent Group",
  step_up_required: false,
  app_id: null,
  env_type_id: null,
  live_broker_count: 0,
  integrations: [{ id: "int-2", name: "GitHub", kind: "oauth" as const, host: "api.github.com", header_name: "Authorization", header_prefix: "Bearer ", query_param: null, env_name: null, path_prefix: null, logo_url: "/logos/connectors/github.svg", status: "pending_auth" }],
};

const sampleIdentity = {
  id: "id-1",
  name: "ci-deploy",
  kind: "ci" as const,
  client_id: "client-1",
  device_key_hint: "abcd",
  credential: "token" as const,
  token_expires_at: "2026-12-28T00:15:00.000Z",
  token_lifetime_seconds: 900,
  status: "active" as const,
  revoked_at: null,
  revoked_by: null,
  created_by: "user-1",
  created_at: "2026-12-28T00:00:00.000Z",
  updated_at: "2026-12-28T00:00:00.000Z",
};

const pageState: {
  groups: Array<typeof researchGroup | typeof codingGroup>;
  identities: Array<typeof sampleIdentity>;
} = {
  groups: [researchGroup, codingGroup],
  identities: [],
};

mock.module("@/api", () => ({
  sdk: {
    applications: {
      getApp: async () => ({ env_types: [] }),
    },
  },
  api: {
    applications: {
      allApplications: () => ({ data: [], isPending: false }),
    },
    agentVault: {
      accessGroups: () => ({
        data: pageState.groups,
        isPending: false,
        error: null,
        refetch: () => undefined,
      }),
      accessGroup: () => ({
        data: pageState.groups[0] ?? null,
        isPending: false,
        isError: false,
        refetch: () => undefined,
      }),
      createAccessGroup: () => ({ mutate: () => undefined, isPending: false }),
      updateAccessGroup: () => ({ mutate: () => undefined, isPending: false }),
      deleteAccessGroup: () => ({ mutate: () => undefined, isPending: false }),
      connectorCatalog: () => ({
        data: { catalog_id: "envsync-prebuilt", version: "2026-12-28", connectors: [] },
        isPending: false,
      }),
      addAccessGroupIntegration: () => ({ mutate: () => undefined, isPending: false }),
      updateAccessGroupIntegration: () => ({ mutate: () => undefined, isPending: false }),
      startAccessGroupOAuth: () => ({ mutate: () => undefined, isPending: false }),
      deleteAccessGroupIntegration: () => ({ mutate: () => undefined, isPending: false }),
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
      createMachineIdentity: () => ({ mutate: () => undefined, isPending: false }),
      rotateMachineIdentity: () => ({ mutate: () => undefined, isPending: false }),
      upsertMachinePolicy: () => ({ mutate: () => undefined, isPending: false }),
      deleteMachinePolicy: () => ({ mutate: () => undefined, isPending: false }),
    },
  },
}));

import AgentVault, {
  BROKER_AGENT_COMMAND,
  BROKER_AGENT_PROXY_COMMAND,
  BrokerLaunchCard,
} from "./index";
import { policyDialogCopy } from "./PolicyEditorDialog";
import { brokerProxyCommand, brokerRunCommand, quoteBrokerAccess } from "./broker-command";

function renderPage(initialEntries: string[] = ["/org/agent-access"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(MemoryRouter, { initialEntries }, createElement(AgentVault)),
    ),
  );
}

describe.serial("agent vault page", () => {
  test("lists Access Groups and offers create identity, rotate, and policy actions", () => {
    pageState.groups = [researchGroup, codingGroup];
    const html = renderPage();
    expect(html).toContain("Agent Access");
    expect(html).toContain("Access Groups");
    expect(html).toContain("Research Group");
    expect(html).toContain("Coding Agent Group");
    expect(html).toContain('data-testid="access-group-open"');
    expect(html).toContain("Create Access Group");
    expect(html).toContain("Create identity");
    expect(html).toContain('data-testid="create-machine-identity"');
    expect(html).toContain("Machine identities");
    expect(html).toContain("No machine identities yet.");
    expect(html).not.toContain("Device public key");
    expect(html).not.toContain("revealed-machine-token");
    expect(html).not.toContain(">Rotate<");
  });

  test("empty state shows both broker commands and a create CTA", () => {
    pageState.groups = [];
    const html = renderPage();
    expect(html).toContain('data-testid="agent-vault-empty"');
    expect(html).toContain(BROKER_AGENT_COMMAND.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
    expect(html).toContain(BROKER_AGENT_PROXY_COMMAND.replace(/</g, "&lt;").replace(/>/g, "&gt;"));
    expect(html).toContain("envsync broker --access");
    expect(html).toContain("--proxy localhost:13337");
    expect(html).toContain("15 minutes");
    expect(html).toContain("Create Access Group");
    expect(html).toContain("Create identity");
    expect(html).toContain('data-testid="create-machine-identity"');
    expect(html).not.toContain("revealed-machine-token");
    expect(html).not.toContain(">Rotate<");
    pageState.groups = [researchGroup, codingGroup];
  });

  test("launch card quotes spaced group names and copies the proxy form", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToStaticMarkup(
      createElement(QueryClientProvider, { client }, createElement(BrokerLaunchCard, { groupName: "Research Group" })),
    );
    const encode = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#x27;");
    expect(html).toContain(encode(brokerRunCommand("Research Group")));
    expect(html).toContain(encode(brokerProxyCommand("Research Group")));
    expect(html).toContain("--access &#x27;Research Group&#x27;");
    expect(html).toContain("--proxy localhost:13337");
    expect(html).toContain('data-testid="copy-broker-proxy-command"');
    expect(quoteBrokerAccess("research-tooling")).toBe("research-tooling");
    expect(quoteBrokerAccess("$(reboot)")).toBe("'$(reboot)'");
    expect(quoteBrokerAccess("`id`")).toBe("'`id`'");
    expect(quoteBrokerAccess("O'Brien Group")).toBe(`'O'\\''Brien Group'`);
  });

  test("lists a machine identity with rotate and policy actions", () => {
    pageState.identities = [sampleIdentity];
    const html = renderPage();
    expect(html).toContain("ci-deploy");
    expect(html).toContain('data-testid="machine-identity-row"');
    expect(html).toContain('data-testid="rotate-machine-identity"');
    expect(html).toContain("Rotate");
    expect(html).toContain('data-testid="edit-machine-policy"');
    expect(html).toContain("Policies");
    expect(html).toContain('data-testid="revoke-machine-identity"');
    pageState.identities = [];
  });

  test("project access card can persist step_up_required", () => {
    pageState.groups = [{ ...researchGroup, step_up_required: true }];
    const html = renderPage(["/org/agent-access?group=Research%20Group"]);
    expect(html).toContain('data-testid="stamp-step-up"');
    expect(html).toContain('data-testid="save-project-access"');
    expect(html).toContain("Require step-up to inject");
    pageState.groups = [researchGroup, codingGroup];
  });

  test("policy copy denies by default for token and broker identities", () => {
    for (const credential of [undefined, "token", "dpop", "other"]) {
      const copy = policyDialogCopy({
        credential,
        accessName: "research-tooling",
        hasPolicies: false,
      });
      expect(copy.description).toContain("Deny by default");
      expect(copy.empty).toBe("No policies — everything is denied.");
      expect(copy.description).not.toContain("when no policy is set");
    }
  });
});
