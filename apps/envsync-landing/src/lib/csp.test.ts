import { expect, test } from "bun:test";

import { scriptHashes, strictContentSecurityPolicy } from "./csp";

test("auth CSP names hosts and refuses inline or wildcard script sources", () => {
  const policy = strictContentSecurityPolicy({
    connectSrc: ["https://api.envsync.cloud", "https://auth.envsync.cloud"],
    scriptHashes: ["'sha256-abc'"],
  });
  expect(policy).not.toContain("'unsafe-inline'");
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).not.toContain("*");
  expect(policy).toContain("script-src 'self' 'sha256-abc'");
  expect(policy).toContain("connect-src 'self' https://api.envsync.cloud https://auth.envsync.cloud");
});

test("inline script hashes ignore external scripts", () => {
  const hashes = scriptHashes('<script src="/runtime-config.js"></script><script>var ready = 1;</script>');
  expect(hashes).toHaveLength(1);
  expect(hashes[0]?.startsWith("'sha256-")).toBe(true);
});
