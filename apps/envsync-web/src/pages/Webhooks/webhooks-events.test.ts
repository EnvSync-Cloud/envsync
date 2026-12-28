import { describe, expect, test } from "bun:test";

import { WEBHOOK_EVENT_CATEGORIES, WEBHOOK_EVENTS } from "@/constants";

describe("webhook event labels", () => {
  test("list labels match Create dialog snake_case audit actions", () => {
    expect(WEBHOOK_EVENTS).toEqual(WEBHOOK_EVENT_CATEGORIES.flatMap((category) => category.events));
    expect(WEBHOOK_EVENTS.some((event) => event.value === "env_created")).toBe(true);
    expect(WEBHOOK_EVENTS.some((event) => event.value === "app_created")).toBe(true);
    expect(WEBHOOK_EVENTS.some((event) => event.value === "env.created")).toBe(false);
    expect(WEBHOOK_EVENTS.some((event) => event.value.startsWith("deployment."))).toBe(false);
  });
});
