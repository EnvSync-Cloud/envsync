import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Access } from "@shell/lib/access";

import { addOns, planFeatures, planName } from "./plans";

const api = join(import.meta.dir, "../../../../envsync-api/src/services");
const catalog = readFileSync(join(api, "plan.catalog.ts"), "utf8");
const entitlements = readFileSync(join(api, "entitlement.types.ts"), "utf8");

const words = (source: string, from: RegExp, item = /"(\w+)"/g) =>
  [...(source.match(from)?.[1] ?? "").matchAll(item)].map(([, name]) => name!);
const limitsOf = (block: RegExp) => new Set(words(catalog, block, /(\w+): true/g));

const plusLimits = limitsOf(/function plusLimits[\s\S]*?return \{([\s\S]*?)\};/);
const enterpriseLimits = limitsOf(/ENTERPRISE_LIMITS: PlanLimits = \{([\s\S]*?)\};/);
const plusFeatures = new Set(words(catalog, /PLUS_EE_FEATURES[^=]*= \[([^\]]*)\]/));
const everyFeature = new Set(words(entitlements, /ENTERPRISE_FEATURES = \[([^\]]*)\]/));

const accessFrom = (features: Set<string>, limits: Set<string>) =>
  ({ has: (name: string) => features.has(name), planned: (name: string) => limits.has(name) }) as Access;

test("the lowest plan of each feature matches the API", () => {
  const plus = accessFrom(plusFeatures, plusLimits);
  const enterprise = accessFrom(everyFeature, enterpriseLimits);
  for (const feature of planFeatures) {
    expect([feature.name, feature.on(plus)]).toEqual([feature.name, feature.plan === "plus"]);
    expect([feature.name, feature.on(enterprise)]).toEqual([feature.name, true]);
  }
});

test("add-ons are the API's control flags", () => {
  const flags = words(entitlements, /CONTROL_FLAGS = \[([^\]]*)\]/);
  expect(addOns.map((one) => one.feature).sort()).toEqual(flags.sort());
});

test("plans have the names people know", () => {
  expect(words(catalog, /PLAN_IDS = \[([^\]]*)\]/).map(planName)).toEqual(["Developer", "Plus+", "Enterprise"]);
});
