import { expect, test } from "bun:test";

import { type Attempt, check, type Rule } from "./agent-rule";

const rule: Rule = { action: "read", folder: "/reports", env: "Staging" };
const attempt: Attempt = { action: "read", path: "/reports/DATABASE_URL", env: "Staging" };

test("nothing is allowed without a rule", () => {
  expect(check(null, attempt).ok).toBe(false);
});

test("a rule covers its action, folder and environment together", () => {
  expect(check(rule, attempt).ok).toBe(true);
  expect(check(rule, { ...attempt, action: "run" }).ok).toBe(false);
  expect(check(rule, { ...attempt, env: "Production" }).ok).toBe(false);
  expect(check(rule, { ...attempt, path: "/billing/STRIPE_KEY" }).ok).toBe(false);
});

test("a folder doesn't cover another that starts with the same letters", () => {
  expect(check(rule, { ...attempt, path: "/reports-old/KEY" }).ok).toBe(false);
});

test("the root folder covers every path", () => {
  expect(check({ ...rule, folder: "/" }, { ...attempt, path: "/billing/STRIPE_KEY" }).ok).toBe(
    true,
  );
});
