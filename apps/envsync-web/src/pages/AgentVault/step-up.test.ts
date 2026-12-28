import { describe, expect, test } from "bun:test";

import {
  consumeStepUpCompleted,
  isStepUpCallbackState,
  markStepUpCompleted,
  memoryStepUpStorage,
  openStepUpAuthorizeUrl,
  planStepUpNavigation,
  STEP_UP_DONE_KEY,
  STEP_UP_STATE_KEY,
  stepUpUrlFromError,
  safeBrowserReturnPath,
} from "./step-up";

const STATE = `su_${"a".repeat(43)}`;

function authorizeUrl(state = STATE) {
  const params = new URLSearchParams({
    client_id: "envsync-web",
    response_type: "code",
    redirect_uri: "http://app.lvh.me:8001/auth/callback",
    state,
    prompt: "login",
    max_age: "0",
    scope: "openid email profile step_up",
  });
  return `https://atrium.example/oauth/authorize?${params.toString()}`;
}

describe("agent vault step-up navigation", () => {
  test("plans a full authorize url and rejects a bare step-up link", () => {
    const href = authorizeUrl();
    const plan = planStepUpNavigation(href);
    expect(plan.href).toBe(href);
    expect(plan.state).toBe(STATE);
    expect(new URL(href).searchParams.get("scope")).toBe("openid email profile step_up");

    expect(() =>
      planStepUpNavigation("https://atrium.example/oauth/authorize?prompt=login&scope=step_up"),
    ).toThrow("Step-up link is missing OAuth parameters.");
    expect(isStepUpCallbackState(STATE)).toBe(true);
    expect(isStepUpCallbackState("6d1c0c3e-1b2a-4f0a-9c1d-1234567890ab")).toBe(false);
    expect(isStepUpCallbackState(null)).toBe(false);
  });

  test("opens the original authorize url and remembers its state", () => {
    const href = authorizeUrl();
    const storage = memoryStepUpStorage();
    const assigned: string[] = [];
    openStepUpAuthorizeUrl({
      authorizeUrl: href,
      assign: (url) => assigned.push(url),
      storage,
    });
    expect(assigned).toEqual([href]);
    expect(storage.getItem(STEP_UP_STATE_KEY)).toBe(STATE);

    const missed: string[] = [];
    expect(() =>
      openStepUpAuthorizeUrl({
        authorizeUrl: "https://atrium.example/oauth/authorize?prompt=login&max_age=0&scope=step_up",
        assign: (url) => missed.push(url),
        storage,
      }),
    ).toThrow("Step-up link is missing OAuth parameters.");
    expect(missed).toEqual([]);
  });

  test("reads the step-up error url and consumes the completion flag once", () => {
    expect(
      stepUpUrlFromError({
        status: 403,
        body: { code: "STEP_UP_REQUIRED", authorize_url: "https://atrium.example/oauth/authorize" },
      }),
    ).toBe("https://atrium.example/oauth/authorize");
    expect(stepUpUrlFromError(new Error("nope"))).toBeNull();
    expect(stepUpUrlFromError({ status: 500, body: { code: "STEP_UP_REQUIRED" } })).toBeNull();

    const storage = memoryStepUpStorage();
    expect(consumeStepUpCompleted(storage)).toBe(false);
    markStepUpCompleted(storage);
    expect(storage.getItem(STEP_UP_DONE_KEY)).toBe("1");
    expect(consumeStepUpCompleted(storage)).toBe(true);
    expect(consumeStepUpCompleted(storage)).toBe(false);
  });

  test("keeps the browser on Agent Access for an unsafe return path", () => {
    expect(safeBrowserReturnPath("/org/agent-access")).toBe("/org/agent-access");
    expect(safeBrowserReturnPath("/org/agent-vault")).toBe("/org/agent-vault");
    expect(safeBrowserReturnPath("https://evil.example/phish")).toBe("/org/agent-access");
    expect(safeBrowserReturnPath("//evil.example")).toBe("/org/agent-access");
    expect(safeBrowserReturnPath("/\\evil")).toBe("/org/agent-access");
  });
});
