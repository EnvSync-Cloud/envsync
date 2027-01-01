import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { scriptHashes } from "@/lib/csp";
import { authHeadersFile } from "../../scripts/auth-csp";

const appDir = resolve(import.meta.dir, "../..");
const dist = resolve(appDir, "dist");

test("the SPA shell is prerendered to /auth, not /shell", () => {
  const vite = readFileSync(resolve(appDir, "vite.config.ts"), "utf8");
  const spa = vite.slice(vite.indexOf("spa:"));
  expect(spa).toMatch(/maskPath:\s*"\/auth"/);
  expect(spa).toMatch(/outputPath:\s*"\/auth"/);
  expect(spa).not.toMatch(/outputPath:\s*"\/shell"/);
  const script = readFileSync(resolve(appDir, "scripts/auth-csp.ts"), "utf8");
  expect(script).toContain("auth.html");
  expect(script).not.toContain("shell.html");
});

test("the /auth CSP block hashes inline scripts and drops a stale /shell block", () => {
  const html = [
    '<script src="/runtime-config.js"></script>',
    "<script>var ready = 1;</script>",
    '<script type="application/ld+json">{"@type":"WebSite"}</script>',
  ].join("");
  const headers = [
    "/assets/*",
    "  Cache-Control: public, max-age=31536000, immutable",
    "",
    "/shell",
    "  Content-Security-Policy: default-src 'self'",
    "",
    "/auth",
    "  Content-Security-Policy: default-src 'self'",
    "",
  ].join("\n");
  const next = authHeadersFile(headers, html);
  expect(next).toContain("/assets/*\n  Cache-Control: public, max-age=31536000, immutable");
  expect(next).not.toContain("/shell");
  const blocks = next.trim().split("\n\n").filter((block) => block.startsWith("/auth\n"));
  expect(blocks).toHaveLength(1);
  const policy = blocks[0] ?? "";
  for (const hash of scriptHashes(html)) expect(policy).toContain(hash);
  expect(policy.match(/'sha256-/g)?.length).toBe(scriptHashes(html).length);
  expect(policy).not.toContain("'unsafe-inline'");
  expect(authHeadersFile(next, html)).toBe(next);
});

const authHtmlPath = resolve(dist, "auth.html");

test.skipIf(!existsSync(authHtmlPath))(
  "the build serves the /auth shell and keeps legacy redirects",
  () => {
    const html = readFileSync(authHtmlPath, "utf8");
    expect(existsSync(resolve(dist, "shell.html"))).toBe(false);
    expect(html).toContain("Sign in to EnvSync");
    expect(html).not.toContain("Page not found");
    expect(html).not.toContain("There’s no page here.");
    const urls = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((match) => match[1] ?? "");
    expect(urls.some((url) => url.startsWith("/assets/"))).toBe(true);
    for (const url of urls) {
      expect(
        url.startsWith("/") || url.startsWith("https://") || url.startsWith("http://"),
      ).toBe(true);
    }

    for (const file of ["index.html", "404.html", "pricing.html", "about.html", "trust.html"]) {
      expect(existsSync(resolve(dist, file))).toBe(true);
    }
    expect(readFileSync(resolve(dist, "404.html"), "utf8")).toContain("Page not found");
    expect(readFileSync(resolve(dist, "index.html"), "utf8")).not.toContain("Page not found");

    const headers = readFileSync(resolve(dist, "_headers"), "utf8");
    const authBlocks = headers.split("\n\n").filter((block) => block.startsWith("/auth\n"));
    expect(authBlocks).toHaveLength(1);
    const policy = authBlocks[0] ?? "";
    const hashes = scriptHashes(html);
    expect(hashes.length).toBeGreaterThan(0);
    for (const hash of hashes) expect(policy).toContain(hash);
    expect(policy.match(/'sha256-/g)?.length).toBe(hashes.length);
    expect(headers).not.toContain("/shell");
    expect(headers).toContain("/assets/*");

    const sitemap = readFileSync(resolve(dist, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("https://envsync.cloud/pricing");
    expect(sitemap).not.toContain("https://envsync.cloud/auth");
    expect(sitemap).not.toContain("https://envsync.cloud/404");

    const redirects = readFileSync(resolve(dist, "_redirects"), "utf8");
    expect(redirects).toContain("/onboarding /auth 301");
    expect(redirects).toContain("/onboard /auth 301");
    expect(redirects).toContain("/onboarding/accept-org-invite/* /auth?invite_code=:splat 301");
    expect(redirects).toContain("/onboarding/accept-user-invite/* /auth?invite_code=:splat 301");
    expect(redirects).not.toContain(" 200");
    expect(redirects).not.toContain("/shell");
  },
);
