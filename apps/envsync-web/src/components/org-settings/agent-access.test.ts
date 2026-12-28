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
  source: "dcr",
};

const approvedAgent: AgentAccessItem = {
  id: "agent-row-2",
  client_id: "agent_approved",
  client_name: "OpenCode",
  approval_status: "approved",
  kind: "agent_access",
  source: "dcr",
};

const revokedAgent: AgentAccessItem = {
  id: "agent-row-3",
  client_id: "agent_revoked",
  client_name: "Revoked probe",
  approval_status: "revoked",
  kind: "agent_access",
  source: "dcr",
};

const pendingAtriumAgent: AgentAccessItem = {
  id: "agent-row-4",
  client_id: "agent_atrium_pending",
  client_name: "Pipeline Bot",
  approval_status: "pending",
  kind: "agent_access",
  source: "atrium_oauth",
  atrium_client_id: "pipeline-bot",
};

const approvedAtriumAgent: AgentAccessItem = {
  id: "agent-row-5",
  client_id: "agent_atrium_approved",
  client_name: "Atrium MCP",
  approval_status: "approved",
  kind: "agent_access",
  source: "atrium_oauth",
  atrium_client_id: "atrium-mcp",
};

const cimdAgent: AgentAccessItem = {
  id: "agent-row-6",
  client_id: "agent_cimd",
  client_name: "Docs <img src=x onerror=alert(1)> Bot\u202Eevil",
  approval_status: "approved",
  kind: "agent_access",
  source: "atrium_oauth",
  atrium_client_id: "https://mcp-client.example/oauth",
  logo_uri: "https://mcp-client.example/logo.png",
  client_uri: "https://mcp-client.example/",
  is_cimd: true,
};

const unsafeCimdAgent: AgentAccessItem = {
  id: "agent-row-7",
  client_id: "agent_cimd_unsafe",
  client_name: "",
  approval_status: "pending",
  kind: "agent_access",
  source: "atrium_oauth",
  atrium_client_id: "https://mcp-client.example/oauth-client",
  logo_uri: "javascript:alert(1)",
  client_uri: "http://mcp-client.example/",
  is_cimd: true,
};

function rowHtml(html: string, id: string) {
  const marker = `data-testid="agent-access-row-${id}"`;
  const markerAt = html.indexOf(marker);
  expect(markerAt).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<tr", markerAt);
  expect(start).toBeGreaterThan(-1);
  const rowEnd = html.indexOf("</tr>", markerAt);
  expect(rowEnd).toBeGreaterThan(-1);
  return html.slice(start, rowEnd + "</tr>".length);
}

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
    expect(html).toContain("text-accent-ink");
    expect(html).toContain("text-red-400");

    const pendingRow = rowHtml(html, "agent-row-1");
    expect(pendingRow).toContain('data-testid="agent-status-agent-row-1"');
    expect(pendingRow).toContain(">Pending<");
    expect(pendingRow).not.toContain(">Approved<");
    expect(pendingRow).not.toContain(">Revoked<");
    expect(pendingRow).toContain(">DCR<");
    expect(pendingRow).toContain('data-testid="approve-agent-agent-row-1"');
    expect(pendingRow).toContain("Approving…");
    expect(pendingRow).toContain('data-testid="deny-agent-agent-row-1"');
    expect(pendingRow).toContain("disabled");

    const approvedRow = rowHtml(html, "agent-row-2");
    expect(approvedRow).toContain('data-testid="agent-status-agent-row-2"');
    expect(approvedRow).toContain(">Approved<");
    expect(approvedRow).not.toContain(">Pending<");
    expect(approvedRow).not.toContain(">Revoked<");
    expect(approvedRow).toContain('data-testid="revoke-agent-agent-row-2"');
    expect(approvedRow).toContain("Revoke");
    expect(approvedRow).not.toContain('data-testid="approve-agent-agent-row-2"');
    expect(approvedRow).toContain("disabled");

    const revokedRow = rowHtml(html, "agent-row-3");
    expect(revokedRow).toContain('data-testid="agent-status-agent-row-3"');
    expect(revokedRow).toContain(">Revoked<");
    expect(revokedRow).not.toContain(">Pending<");
    expect(revokedRow).not.toContain(">Approved<");
    expect(revokedRow).not.toContain('data-testid="revoke-agent-agent-row-3"');
    expect(html).toContain("font-mono");
  });

  test("offers Deny and Revoke on Atrium-linked rows", () => {
    const html = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [pendingAtriumAgent, approvedAtriumAgent, pendingAgent, approvedAgent],
        registration: "on",
      }),
    );

    const pendingAtrium = rowHtml(html, "agent-row-4");
    expect(pendingAtrium).toContain('data-source="atrium_oauth"');
    expect(pendingAtrium).toContain(">Atrium OAuth<");
    expect(pendingAtrium).toContain(">Unverified metadata<");
    expect(pendingAtrium).toContain('data-testid="approve-agent-agent-row-4"');
    expect(pendingAtrium).toContain("Approve");
    expect(pendingAtrium).toContain('data-testid="deny-agent-agent-row-4"');
    expect(pendingAtrium).toContain("Deny");

    const approvedAtrium = rowHtml(html, "agent-row-5");
    expect(approvedAtrium).toContain('data-source="atrium_oauth"');
    expect(approvedAtrium).toContain(">Atrium OAuth<");
    expect(approvedAtrium).toContain(">Unverified metadata<");
    expect(approvedAtrium).toContain('data-testid="revoke-agent-agent-row-5"');
    expect(approvedAtrium).toContain("Revoke");

    const pendingDcr = rowHtml(html, "agent-row-1");
    expect(pendingDcr).toContain('data-source="dcr"');
    expect(pendingDcr).toContain(">DCR<");
    expect(pendingDcr).toContain('data-testid="deny-agent-agent-row-1"');
    expect(pendingDcr).toContain("Deny");

    const approvedDcr = rowHtml(html, "agent-row-2");
    expect(approvedDcr).toContain('data-testid="revoke-agent-agent-row-2"');
    expect(approvedDcr).toContain("Revoke");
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

  test("renders CIMD metadata with a safe logo, escaped name, and client ID URL", () => {
    const html = renderToStaticMarkup(
      createElement(AgentAccessQueue, {
        items: [cimdAgent, unsafeCimdAgent],
        registration: "on",
      }),
    );

    const cimdRow = rowHtml(html, "agent-row-6");
    expect(cimdRow).toContain('data-is-cimd="true"');
    expect(cimdRow).toContain(">CIMD<");
    expect(cimdRow).toContain(">Atrium OAuth<");
    expect(cimdRow).toContain(">Unverified metadata<");
    expect(cimdRow).toContain("Docs");
    expect(cimdRow).toContain("Bot");
    expect(cimdRow).not.toContain("<img src=x");
    expect(cimdRow).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(cimdRow).not.toContain("\u202E");
    expect(cimdRow).toContain("https://mcp-client.example/oauth");
    expect(cimdRow).toContain('data-testid="agent-logo-agent-row-6"');
    expect(cimdRow).toContain('src="https://mcp-client.example/logo.png"');
    expect(cimdRow.toLowerCase()).toContain('referrerpolicy="no-referrer"');
    expect(cimdRow.toLowerCase()).toContain('crossorigin="anonymous"');
    expect(cimdRow).toContain('data-testid="agent-client-uri-agent-row-6"');
    expect(cimdRow).toContain('href="https://mcp-client.example/"');
    expect(cimdRow).toContain('rel="noopener noreferrer"');
    expect(cimdRow).toContain(">https://mcp-client.example/oauth<");
    expect(cimdRow).not.toContain(">agent_cimd<");

    const unsafeRow = rowHtml(html, "agent-row-7");
    expect(unsafeRow).toContain('data-testid="agent-logo-fallback-agent-row-7"');
    expect(unsafeRow).not.toContain("javascript:alert(1)");
    expect(unsafeRow).not.toContain('href="http://mcp-client.example/"');
    expect(unsafeRow).toContain("https://mcp-client.example/oauth-client");
    expect(unsafeRow).toContain(">CIMD<");
  });
});
