import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { labelForSegment } from "../../lib/breadcrumbs";
import { orgAgentAccessPath } from "../../lib/app-routes";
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

  test("points organization settings at the agent access queue", () => {
    expect(orgAgentAccessPath()).toBe("/org/agent-access");
    expect(labelForSegment("agent-access")).toBe("Agent access");
    expect(getWebRoutes(coreWebModules).some((route) => route.path === "org/agent-access")).toBe(true);

    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(AgentAccessSettingsLink)),
    );
    expect(html).toContain('data-testid="agent-access-settings-link"');
    expect(html).toContain('href="/org/agent-access"');
  });
});
