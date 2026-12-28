import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("pairing code is a passive confirmation badge", () => {
  const source = readFileSync(join(import.meta.dir, "Onboard.tsx"), "utf8");
  expect(source).toContain('data-testid="onboard-pairing-code"');
  expect(source).toContain("Matches your terminal");
  expect(source).not.toMatch(/type the pairing|enter the pairing|Pairing code:/i);
});
