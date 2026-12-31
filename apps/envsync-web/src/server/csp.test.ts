import { expect, test } from "bun:test";

import { dashboardContentSecurityPolicy } from "./csp.server";

test("dashboard CSP hashes inline scripts and names connect hosts", () => {
  const policy = dashboardContentSecurityPolicy(
    '<script src="/assets/app.js"></script><script>window.__ready = true</script>',
    ["https://api.envsync.cloud"],
  );
  expect(policy).not.toContain("'unsafe-inline'");
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).not.toContain("*");
  expect(policy).toContain("script-src 'self' 'sha256-");
  expect(policy).toContain("connect-src 'self' https://api.envsync.cloud");
});
