import { describe, expect, test } from "bun:test";

import {
  PRODUCT_TOUR_STEPS,
  resolveTourSteps,
  shouldAutoStart,
  tourAnalyticsPayload,
  type ProductTourStepInfo,
} from "./product-tour";

function availability(overrides: Record<string, boolean> = {}): ProductTourStepInfo[] {
  return PRODUCT_TOUR_STEPS.map((step) => ({
    id: step.id,
    available: overrides[step.id] ?? true,
  }));
}

function visible(...ids: string[]) {
  return (selector: string) => ids.some((id) => selector.includes(`tour-${id}"`));
}

describe("resolveTourSteps", () => {
  test("keeps every step the org has and every step anchored on screen", () => {
    const steps = resolveTourSteps(PRODUCT_TOUR_STEPS, availability(), visible(
      "projects",
      "environments",
      "secrets",
      "agent-vault",
      "ai-gateway",
      "settings",
    ));
    expect(steps.map((entry) => entry.step.id)).toEqual([
      "projects",
      "environments",
      "secrets",
      "agent-vault",
      "ai-gateway",
      "settings",
    ]);
  });

  test("skips steps for features the org does not have", () => {
    const steps = resolveTourSteps(
      PRODUCT_TOUR_STEPS,
      availability({ "agent-vault": false, "ai-gateway": false }),
      visible("projects", "environments", "secrets", "settings"),
    );
    expect(steps.map((entry) => entry.step.id)).toEqual([
      "projects",
      "environments",
      "secrets",
      "settings",
    ]);
  });

  test("skips a step whose anchor is not on screen", () => {
    const steps = resolveTourSteps(PRODUCT_TOUR_STEPS, availability(), visible("projects", "settings"));
    expect(steps.map((entry) => entry.step.id)).toEqual(["projects", "settings"]);
  });

  test("resolves the first visible selector of each step", () => {
    const steps = resolveTourSteps(
      PRODUCT_TOUR_STEPS,
      availability(),
      (selector) => selector.includes("shell-nav-applications"),
    );
    expect(steps).toHaveLength(1);
    expect(steps[0].selector).toContain("shell-nav-applications");
  });
});

describe("tourAnalyticsPayload", () => {
  test("carries only step names and counts", () => {
    const payload = tourAnalyticsPayload("projects", 4);
    expect(payload).toEqual({ name: "projects", count: 4 });
    expect(Object.keys(payload).sort()).toEqual(["count", "name"]);
  });
});

describe("shouldAutoStart", () => {
  const state = { enabled: true, auto_start: true };

  test("starts when the server opts in and this session has not run it", () => {
    expect(shouldAutoStart({ state, alreadyRanThisSession: false })).toBe(true);
  });

  test("never starts twice in one session", () => {
    expect(shouldAutoStart({ state, alreadyRanThisSession: true })).toBe(false);
  });

  test("does not start when the flag is off or the user is not eligible", () => {
    expect(shouldAutoStart({ state: { enabled: false, auto_start: true }, alreadyRanThisSession: false })).toBe(false);
    expect(shouldAutoStart({ state: { enabled: true, auto_start: false }, alreadyRanThisSession: false })).toBe(false);
    expect(shouldAutoStart({ state: undefined, alreadyRanThisSession: false })).toBe(false);
  });
});
