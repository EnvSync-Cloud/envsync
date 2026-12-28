import { describe, expect, test } from "bun:test";

import {
  PRODUCT_TOUR_QUERY_KEY,
  PRODUCT_TOUR_STEPS,
  productTourQueryKey,
  recordStartAfterModuleLoad,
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
  test("describes AI Providers rather than usage-only copy", () => {
    const step = PRODUCT_TOUR_STEPS.find((entry) => entry.id === "ai-gateway");
    expect(step?.title).toBe("AI Providers");
    expect(step?.body).toContain("connect organization model keys");
    expect(step?.selectors).toEqual([
      '[data-tour="tour-ai-gateway"]',
      '[data-testid="shell-nav-ai-gateway"]',
    ]);
  });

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

  test("a step with no availability row is skipped", () => {
    // The server knows nothing about `ai-gateway`: the row is absent, not false.
    const steps = resolveTourSteps(
      PRODUCT_TOUR_STEPS,
      availability().filter((item) => item.id !== "ai-gateway"),
      visible(
        "projects",
        "environments",
        "secrets",
        "agent-vault",
        "ai-gateway",
        "settings",
      ),
    );
    expect(steps.map((entry) => entry.step.id)).toEqual([
      "projects",
      "environments",
      "secrets",
      "agent-vault",
      "settings",
    ]);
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

  test("keeps Agent Access when only the product switcher trigger is on screen", () => {
    const steps = resolveTourSteps(
      PRODUCT_TOUR_STEPS,
      availability(),
      (selector) =>
        selector.includes('data-testid="product-switcher-trigger"') &&
        selector.includes('data-agent-access-available="true"'),
    );
    expect(steps.map((entry) => entry.step.id)).toEqual(["agent-vault"]);
    expect(steps[0].selector).toContain("product-switcher-trigger");
  });

  test("prefers Agent Access sidebar anchors over the switcher trigger", () => {
    const steps = resolveTourSteps(
      PRODUCT_TOUR_STEPS,
      availability({
        projects: false,
        environments: false,
        secrets: false,
        "ai-gateway": false,
        settings: false,
      }),
      (selector) =>
        selector.includes("shell-nav-agent-vault") ||
        selector.includes("product-switcher-trigger"),
    );
    expect(steps).toHaveLength(1);
    expect(steps[0].step.id).toBe("agent-vault");
    expect(steps[0].selector).toContain("shell-nav-agent-vault");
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

describe("productTourQueryKey", () => {
  test("tour query key includes user and org", () => {
    const key = productTourQueryKey("user-42", "org-7");
    expect(key).toContain("user-42");
    expect(key).toContain("org-7");
    expect(key).toContain(PRODUCT_TOUR_QUERY_KEY);
    // Two users or two orgs never share a cache entry.
    expect(productTourQueryKey("user-42", "org-7")).toEqual(key);
    expect(productTourQueryKey("user-43", "org-7")).not.toEqual(key);
    expect(productTourQueryKey("user-42", "org-8")).not.toEqual(key);
  });
});

describe("recordStartAfterModuleLoad", () => {
  test("started is recorded after the tour module loads", async () => {
    const events: string[] = [];
    const module = await recordStartAfterModuleLoad(
      async () => {
        events.push("load");
        return { run: async () => {} };
      },
      async () => {
        events.push("started");
      },
    );

    expect(events).toEqual(["load", "started"]);
    expect(module).not.toBeNull();
  });

  test("a failed module load records nothing so auto-start can retry", async () => {
    const events: string[] = [];
    const module = await recordStartAfterModuleLoad(
      async () => {
        events.push("load");
        throw new Error("driver.js failed to load");
      },
      async () => {
        events.push("started");
      },
    );

    expect(module).toBeNull();
    // Nothing is recorded, so the saved status stays `none`.
    expect(events).toEqual(["load"]);
  });
});
