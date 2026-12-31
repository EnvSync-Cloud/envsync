import { describe, expect, test } from "bun:test";

import { decideAuthEntry, inviteAcceptUrl, landingAuthUrl, locationFromUrl } from "./auth-entry";

const local = locationFromUrl("http://app.lvh.me:8001");
const production = locationFromUrl("https://app.envsync.cloud");

describe("landingAuthUrl", () => {
  test("pins the landing dev port and strips the app prefix", () => {
    expect(landingAuthUrl(local)).toBe("http://lvh.me:8002/auth");
    expect(landingAuthUrl(locationFromUrl("http://app.localhost:8001"))).toBe("http://localhost:8002/auth");
    expect(landingAuthUrl(locationFromUrl("http://localhost:8001"))).toBe("http://localhost:8002/auth");
  });

  test("strips the production app subdomain", () => {
    expect(landingAuthUrl(production)).toBe("https://envsync.cloud/auth");
  });

  test("prefers the configured landing URL", () => {
    expect(landingAuthUrl(production, "https://example.com/")).toBe("https://example.com/auth");
  });
});

describe("decideAuthEntry", () => {
  const base = {
    hosted: true,
    firstVisit: false,
    hasSession: false,
    orgSlug: null,
    ssoFailed: false,
    location: production,
    landingPageUrl: "https://envsync.cloud",
  };

  test("sends a hosted visitor to the landing auth card", () => {
    expect(decideAuthEntry(base)).toEqual({
      type: "redirect",
      href: "https://envsync.cloud/auth",
    });
  });

  test("keeps an SSO failure on the landing card", () => {
    expect(decideAuthEntry({ ...base, ssoFailed: true })).toEqual({
      type: "redirect",
      href: "https://envsync.cloud/auth?sso=failed",
    });
  });

  test("opens the organization-prefixed dashboard after sign-in", () => {
    expect(decideAuthEntry({ ...base, hasSession: true, orgSlug: "acme" })).toEqual({
      type: "redirect",
      href: "/acme/projects",
    });
  });

  test("keeps a reserved slug on the short address", () => {
    expect(decideAuthEntry({ ...base, hasSession: true, orgSlug: "projects" })).toEqual({
      type: "redirect",
      href: "/projects",
    });
  });

  test("sends a hosted account with no organization back to the card", () => {
    expect(decideAuthEntry({ ...base, hasSession: true, orgSlug: null })).toEqual({
      type: "redirect",
      href: "https://envsync.cloud/auth",
    });
  });

  test("sends a self-hosted first visit to setup, and everyone else to the operator sign-in", () => {
    const selfHosted = { ...base, hosted: false };
    expect(decideAuthEntry({ ...selfHosted, firstVisit: true })).toEqual({
      type: "redirect",
      href: "/setup",
    });
    expect(decideAuthEntry(selfHosted)).toEqual({ type: "oidc" });
    expect(decideAuthEntry({ ...selfHosted, ssoFailed: true })).toEqual({
      type: "recover",
      problem: "Your company's sign-in page didn't let you in. Try again.",
    });
  });

  test("does not open the dashboard for a self-hosted account with no organization", () => {
    expect(decideAuthEntry({ ...base, hosted: false, hasSession: true, orgSlug: null }).type).toBe(
      "recover",
    );
  });
});

describe("inviteAcceptUrl", () => {
  test("uses the landing card when hosted and the dashboard route when self-hosted", () => {
    expect(
      inviteAcceptUrl({
        hosted: true,
        token: "inv_1",
        dashboardUrl: "https://app.envsync.cloud",
        landingPageUrl: "https://envsync.cloud",
      }),
    ).toBe("https://envsync.cloud/auth?invite_code=inv_1");
    expect(
      inviteAcceptUrl({
        hosted: false,
        token: "a/b",
        dashboardUrl: "https://app.example.com/",
      }),
    ).toBe("https://app.example.com/accept-invite/a%2Fb");
  });
});
