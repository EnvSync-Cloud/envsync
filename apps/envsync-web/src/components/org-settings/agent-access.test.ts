import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { labelForSegment } from "../../lib/breadcrumbs";
import { orgAgentAccessPath, orgMcpAgentsPath } from "../../lib/app-routes";
import { coreWebModules } from "../../modules/core-modules";
import { getWebRoutes } from "../../modules/load-modules";
import { SignedInDeviceRow } from "../user-settings/device-row";
import type { SessionDeviceView } from "../user-settings/device-approval";
import { AgentAccessQueue, AgentAccessSettingsLink, type AgentAccessItem } from "./agent-access-queue";

const pendingDevice: SessionDeviceView = {
  id: "device-1",
  label: "CLI",
  client_id: "envsync-cli",
  created_at: "2026-12-07T00:00:00.000Z",
  last_used_at: "2026-12-07T00:00:00.000Z",
  current: false,
  approval_status: "pending",
};

const pendingAgent: AgentAccessItem = {
  id: "agent-row-1",
  client_id: "agent_example",
  client_name: "Local agent",
  approval_status: "pending",
  kind: "agent_access",
};

const approvedAgent: AgentAccessItem = {
  id: "agent-row-2",
  client_id: "agent_approved",
  client_name: "OpenCode",
  approval_status: "approved",
  kind: "agent_access",
};

const revokedAgent: AgentAccessItem = {
  id: "agent-row-3",
  client_id: "agent_revoked",
  client_name: "Revoked probe",
  approval_status: "revoked",
  kind: "agent_access",
};

describe("agent access queue", () => {
  test("lists agent access separately from signed-in devices", () => {
    const agentHtml = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [pendingAgent],
        registration: "off",
      }),
    );
    const deviceHtml = renderToStaticMarkup(
      createElement(SignedInDeviceRow, {
        device: pendingDevice,
        deviceApproval: true,
        pendingAction: null,
        onApprove: () => {},
        onRevoke: () => {},
      }),
    );

    expect(agentHtml).toContain('data-testid="agent-access-queue"');
    expect(agentHtml).toContain('data-kind="agent_access"');
    expect(agentHtml).toContain('data-testid="agent-dcr-registration"');
    expect(agentHtml).toContain('data-state="off"');
    expect(agentHtml).toContain("Local agent");
    expect(agentHtml).toContain("Pending");
    expect(agentHtml).not.toContain("Waiting for approval");
    expect(agentHtml).not.toContain('data-testid="approve-device"');
    expect(agentHtml).not.toContain("created_at");
    expect(agentHtml).not.toContain("submitter");

    expect(deviceHtml).toContain("Waiting for approval");
    expect(deviceHtml).toContain('data-testid="approve-device"');
    expect(deviceHtml).not.toContain('data-testid="agent-access-queue"');
    expect(deviceHtml).not.toContain("agent_access");
  });

  test("points organization settings at the MCP agents queue", () => {
    expect(orgMcpAgentsPath()).toBe("/org/mcp-agents");
    expect(orgAgentAccessPath()).toBe("/org/agent-access");
    expect(labelForSegment("mcp-agents")).toBe("MCP Agents");
    expect(labelForSegment("agent-access")).toBe("Access Groups");
    expect(getWebRoutes(coreWebModules).some((route) => route.path === "org/mcp-agents")).toBe(true);
    expect(getWebRoutes(coreWebModules).some((route) => route.path === "org/agent-access")).toBe(true);
    expect(getWebRoutes(coreWebModules).find((route) => route.path === "org/agent-vault")?.redirectTo).toBe(
      "/org/agent-access",
    );

    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(AgentAccessSettingsLink)),
    );
    expect(html).toContain('data-testid="agent-access-settings-link"');
    expect(html).toContain('href="/org/mcp-agents"');
    expect(html).toContain("MCP agents");
  });

  test("renders a registration card, status badge, and switch control", () => {
    const html = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [pendingAgent],
        registration: "on",
      }),
    );

    expect(html).toContain("Agent DCR registration");
    expect(html).toContain('data-testid="agent-dcr-status"');
    expect(html).toContain(">On<");
    expect(html).toContain('data-state="on"');
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-label="Agent DCR registration"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain("Dynamic Client Registration");
  });

  test("disables the DCR switch while registration is saving", () => {
    const html = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [],
        registration: "off",
        registrationPending: true,
      }),
    );

    expect(html).toContain('data-testid="agent-dcr-registration"');
    expect(html).toContain("disabled");
    expect(html).toContain(">Off<");
  });

  test("renders a registered-agents table with copy, badges, and actions", () => {
    const html = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [pendingAgent, approvedAgent, revokedAgent],
        registration: "on",
        pendingAction: { id: "agent-row-1", type: "approve" },
      }),
    );

    expect(html).toContain(">Agent<");
    expect(html).toContain(">Agent ID<");
    expect(html).toContain(">Status<");
    expect(html).toContain(">Actions<");
    expect(html).toContain("<table");
    expect(html).toContain('data-testid="agent-access-row-agent-row-1"');
    expect(html).toContain('data-client-id="agent_example"');
    expect(html).toContain('data-testid="copy-agent-id-agent-row-1"');
    expect(html).toContain("Copy agent ID");
    expect(html).toContain("Copy");
    expect(html).toContain('data-testid="agent-status-agent-row-1"');
    expect(html).toContain("text-amber-200");
    expect(html).toContain("Pending");
    expect(html).toContain("text-accent-ink");
    expect(html).toContain("Approved");
    expect(html).toContain("text-red-400");
    expect(html).toContain("Revoked");
    expect(html).toContain('data-testid="approve-agent-agent-row-1"');
    expect(html).toContain("Approving…");
    expect(html).toContain('data-testid="deny-agent-agent-row-1"');
    expect(html).toContain("Deny");
    expect(html).toContain('data-testid="revoke-agent-agent-row-2"');
    expect(html).toContain("Revoke");
    expect(html).not.toContain('data-testid="approve-agent-agent-row-2"');
    expect(html).not.toContain('data-testid="revoke-agent-agent-row-3"');
    expect(html).toContain("font-mono");
  });

  test("shows an empty state when no MCP agents are registered", () => {
    const html = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [],
        registration: "off",
      }),
    );

    expect(html).toContain('data-testid="mcp-agents-empty"');
    expect(html).toContain("No MCP agents yet");
    expect(html).toContain("Turn on Agent DCR registration");
    expect(html).not.toContain("<table");
    expect(html).not.toContain('data-testid="approve-agent-');
    expect(html).not.toContain('data-testid="copy-agent-id-');
  });
});
