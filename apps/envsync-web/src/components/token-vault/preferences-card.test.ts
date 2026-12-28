import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import { TokenVaultPreferences, PreferencesSettingsLink } from "./preferences-card";

function renderPreferences(props: Partial<Parameters<typeof TokenVaultPreferences>[0]> = {}) {
  return renderToStaticMarkup(
    createElement(TokenVaultPreferences, {
      isAdmin: true,
      status: "ready",
      settings: {},
      onEnabledChange: () => {},
      ...props,
    }),
  );
}

function controlTag(html: string, testId: string) {
  const match = html.match(new RegExp(`<[^>]*data-testid="${testId}"[^>]*>`));
  return match?.[0] ?? "";
}

function hasDisabledAttribute(tag: string) {
  return /(?:^|\s)disabled(?:=(?:"[^"]*"|'[^']*'|[^\s>]*))?(?:\s|>|$)/.test(tag);
}

describe("token vault preferences", () => {
  test("defaults the toggle off and describes that state", () => {
    const html = renderPreferences({ settings: {} });
    expect(controlTag(html, "token-vault-toggle")).toContain('data-state="unchecked"');
    expect(html).toContain("Off. Agents cannot request secrets.");
    expect(html).toContain("Agents ask for a secret by name.");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('type="text"');
  });

  test("shows the on state from org_enabled", () => {
    const html = renderPreferences({ settings: { org_enabled: true, enabled: true } });
    expect(controlTag(html, "token-vault-toggle")).toContain('data-state="checked"');
    expect(html).toContain("On. Agents can request secrets.");
  });

  test("shows loading and error states", () => {
    const loading = renderPreferences({ status: "loading", settings: null });
    expect(loading).toContain('data-testid="token-vault-preferences-loading"');
    expect(loading).toContain("Loading preferences");
    expect(loading).not.toContain('data-testid="token-vault-toggle"');

    const error = renderPreferences({
      status: "error",
      error: "Preferences could not be loaded",
      settings: null,
      onRetry: () => {},
    });
    expect(error).toContain('data-testid="token-vault-preferences-error"');
    expect(error).toContain("Try Again");
    expect(error).not.toContain('data-testid="token-vault-toggle"');
  });

  test("hides the toggle from non-admins", () => {
    const html = renderPreferences({ isAdmin: false, settings: { org_enabled: true } });
    expect(html).toContain('data-testid="token-vault-preferences-forbidden"');
    expect(html).toContain("Only org admins can change these.");
    expect(html).not.toContain('data-testid="token-vault-toggle"');
  });

  test("shows non-protected auto-approve from the settings field", () => {
    const html = renderPreferences({
      settings: { org_enabled: false, auto_approve_non_protected: true },
    });
    expect(html).toContain('data-testid="approval-policy-non-protected"');
    expect(html).toContain("Non-protected: auto-approve is on.");
    expect(html).toContain("Always on");
    expect(html).toContain("env type: protected");
  });

  test("enables the auto-approve switch when a change handler is provided", () => {
    const withHandler = renderPreferences({
      settings: { auto_approve_non_protected: false },
      onAutoApproveChange: () => {},
    });
    expect(hasDisabledAttribute(controlTag(withHandler, "approval-policy-non-protected"))).toBe(false);

    const withoutHandler = renderPreferences({
      settings: { auto_approve_non_protected: false },
    });
    expect(hasDisabledAttribute(controlTag(withoutHandler, "approval-policy-non-protected"))).toBe(true);
  });

  test("shows auto-approve off when the policy field is absent", () => {
    const html = renderPreferences({ settings: { org_enabled: false } });
    expect(html).toContain("Non-protected: a person approves each release.");
  });

  test("shows auto-approve off when the policy field is false", () => {
    const html = renderPreferences({
      settings: { auto_approve_non_protected: false },
    });
    expect(html).toContain("Non-protected: a person approves each release.");
  });

  test("hides Token Vault and Approval Policy when those sections are unavailable", () => {
    const html = renderPreferences({ availableSections: [] });
    expect(html).toContain("Preferences");
    expect(html).not.toContain('data-testid="token-vault-toggle"');
    expect(html).not.toContain('data-testid="token-vault-approval-policy"');
    expect(html).not.toContain(">Token Vault<");
    expect(html).not.toContain("Approval Policy");
  });

  test("can show Token Vault without Approval Policy", () => {
    const html = renderPreferences({ availableSections: ["token-vault"] });
    expect(html).toContain('data-testid="token-vault-toggle"');
    expect(html).not.toContain('data-testid="token-vault-approval-policy"');
  });

  test("links organization settings to preferences", () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(PreferencesSettingsLink)),
    );
    expect(html).toContain('data-testid="token-vault-preferences-link"');
    expect(html).toContain('href="/org/preferences"');
  });
});
