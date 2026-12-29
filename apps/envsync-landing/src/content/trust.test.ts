import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { CONTROLS, HELP_HREF, SUBPROCESSORS } from "@/content/trust";

const PUBLIC = resolve(import.meta.dir, "../../public");

test("open controls stay marked as pending", () => {
  const pending = CONTROLS.flatMap(({ items }) => items)
    .filter((item) => item.pending)
    .map(({ label }) => label);
  expect(pending).toContain("Penetration test");
  expect(pending).toContain("Encrypted production database backup");
  expect(pending).toHaveLength(7);
});

test("every subprocessor has its logo", () => {
  expect(SUBPROCESSORS.map(({ name }) => name)).toEqual([
    "Cloudflare",
    "NetCup",
    "AWS",
    "GitHub",
    "PostHog",
  ]);
  for (const { logo } of SUBPROCESSORS) {
    expect(existsSync(`${PUBLIC}/images/vendors/${logo}.svg`)).toBe(true);
  }
});

test("the offer to help keeps its address", () => {
  expect(HELP_HREF).toBe(
    "mailto:invest@envsync.cloud?subject=We%20want%20to%20help%20you%20with%20...",
  );
});
