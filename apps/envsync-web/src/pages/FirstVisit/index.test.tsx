import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import FirstVisitPage, { validateSetupForm, type SetupFormDraft } from "./index";

const validDraft: SetupFormDraft = {
  org_name: "Acme",
  org_slug: "acme",
  admin_full_name: "Owner",
  admin_email: "owner@example.com",
  admin_password: "ChangeMe!1a",
};

describe("first visit setup", () => {
  test("asks for the first organization and does not mention a deploy CLI command", () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(FirstVisitPage)),
    );
    expect(html).toContain('data-testid="first-visit-card"');
    expect(html).toContain('data-testid="first-visit-org-name"');
    expect(html).toContain('data-testid="first-visit-email"');
    expect(html).toContain('data-testid="first-visit-password"');
    expect(html).toContain("Create organization");
    expect(html).toContain("Later organizations stay on the deploy CLI");
  });

  test("renders labelled steps and no token gate on first render", () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(FirstVisitPage)),
    );
    expect(html).toContain("Step 1 · Organization");
    expect(html).toContain("Step 2 · Admin account");
    expect(html).not.toContain('data-testid="first-visit-token"');
  });
});

describe("validateSetupForm", () => {
  test("accepts a complete draft", () => {
    expect(validateSetupForm(validDraft)).toEqual({});
  });

  test("requires organization name, email and password", () => {
    const errors = validateSetupForm({
      ...validDraft,
      org_name: " ",
      admin_email: "",
      admin_password: "",
    });
    expect(errors.org_name).toBeTruthy();
    expect(errors.admin_email).toBeTruthy();
    expect(errors.admin_password).toBeTruthy();
  });

  test("rejects a malformed slug and email", () => {
    const errors = validateSetupForm({
      ...validDraft,
      org_slug: "Not A Slug!",
      admin_email: "owner@",
    });
    expect(errors.org_slug).toBeTruthy();
    expect(errors.admin_email).toBeTruthy();
  });

  test("rejects a weak password", () => {
    const errors = validateSetupForm({ ...validDraft, admin_password: "lowercase" });
    expect(errors.admin_password).toBeTruthy();
  });
});
