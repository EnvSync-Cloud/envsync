import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import type { TokenVaultRequestItem } from "@/lib/token-vault-client";

import { AgentWorkspaceView } from "./request-banners";

const hidden = "do-not-render-this-material";

const protectedRequest: TokenVaultRequestItem & { value?: string } = {
  reference: "r1",
  secret_name: "CLOUDFLARE_API_TOKEN",
  agent_label: "deploy-bot",
  app_name: "payments-api",
  environment_type: "production",
  protected: true,
  session_id: "sess_8f2a",
  status: "pending_collection",
  stub: "********",
  value: hidden,
};

const openRequest: TokenVaultRequestItem & { value?: string } = {
  reference: "r2",
  secret_name: "STAGING_DB_URL",
  agent_label: "test-runner",
  app_name: "web-dashboard",
  environment_type: "staging",
  protected: false,
  session_id: "sess_31c9",
  status: "pending_collection",
  stub: "********",
  value: hidden,
};

function workspace(props: Partial<Parameters<typeof AgentWorkspaceView>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(AgentWorkspaceView, {
        isAdmin: true,
        status: "ready",
        enabled: true,
        settings: {},
        requests: [protectedRequest, openRequest],
        ...props,
      }),
    ),
  );
}

describe("token vault request banners", () => {
  test("shows app, environment, protected flag, and secret name", () => {
    const html = workspace();
    expect(html).toContain("payments-api");
    expect(html).toContain("production");
    expect(html).toContain("CLOUDFLARE_API_TOKEN");
    expect(html).toContain("deploy-bot");
    expect(html).toContain("sess_8f2a");
    expect(html).toContain('data-protected="true"');
    expect(html).toContain("web-dashboard");
    expect(html).toContain("staging");
    expect(html).toContain("STAGING_DB_URL");
    expect(html).toContain('data-protected="false"');
  });

  test("requires Provide for protected requests and auto-approves others when the policy is on", () => {
    const html = workspace({
      settings: { org_enabled: true, auto_approve_non_protected: true },
    });
    expect(html).toContain('data-testid="provide-r1"');
    expect(html).toContain("Provide");
    expect(html).toContain("pending human");
    expect(html).toContain('data-banner-state="auto-approved"');
    expect(html).not.toContain('data-testid="provide-r2"');
    expect(html).toContain('data-testid="collect-r1"');
    expect(html).not.toContain('data-testid="collect-r2"');
    expect(html).toContain('type="password"');
    expect(html).not.toContain(hidden);
    expect(html).not.toContain("<textarea");
  });

  test("asks for Provide on non-protected requests when auto-approve is off", () => {
    const html = workspace({ settings: { auto_approve_non_protected: false } });
    expect(html).toContain('data-testid="provide-r1"');
    expect(html).toContain('data-testid="provide-r2"');
    expect(html).toContain('data-testid="collect-r1"');
    expect(html).toContain('data-testid="collect-r2"');
    expect(html).not.toContain("auto-approved");
    expect(html).not.toContain(hidden);
  });

  test("hides banners when token vault is off", () => {
    const html = workspace({ enabled: false, requests: [protectedRequest] });
    expect(html).toContain('data-testid="token-vault-locked"');
    expect(html).toContain("Token Vault is off, so agents can&#x27;t request secrets.");
    expect(html).toContain('href="/org/preferences"');
    expect(html).not.toContain("CLOUDFLARE_API_TOKEN");
    expect(html).not.toContain('data-testid="token-vault-banners"');
    expect(html).not.toContain("pre-seed");
  });

  test("shows an authorized request as a stub, not a value", () => {
    const html = workspace({
      requests: [{ ...protectedRequest, status: "active" }],
    });
    expect(html).toContain("authorized · available to agent");
    expect(html).not.toContain('data-testid="provide-r1"');
    expect(html).toContain('data-testid="token-vault-stub-r1"');
    expect(html).toContain("********");
    expect(html).not.toContain(hidden);
  });
});
