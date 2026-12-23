import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { finishOnboardComplete, parseOnboardCompleteParams } from "./onboard-complete";

test("reads session id and nonce from the complete URL", () => {
  expect(parseOnboardCompleteParams("?sid=ob_abc&n=nonce-1")).toEqual({
    sessionId: "ob_abc",
    nonce: "nonce-1",
  });
  expect(parseOnboardCompleteParams("")).toEqual({ sessionId: "", nonce: "" });
});

test("finishes onboard with SPA home navigation after session mint and reload", async () => {
  const calls: string[] = [];
  await finishOnboardComplete({
    sessionId: "ob_1",
    nonce: "nonce-1",
    completeSession: async (sessionId, nonce) => {
      expect(sessionId).toBe("ob_1");
      expect(nonce).toBe("nonce-1");
      calls.push("complete");
    },
    reloadSession: async () => {
      calls.push("reload");
    },
    navigateHome: () => {
      calls.push("navigate");
    },
  });
  expect(calls).toEqual(["complete", "reload", "navigate"]);
});

test("OnboardComplete uses SPA navigation and never full-reloads on success", () => {
  const source = readFileSync(join(import.meta.dir, "../pages/OnboardComplete.tsx"), "utf8");
  expect(source).toContain('navigate("/", { replace: true })');
  expect(source).toContain("finishOnboardComplete");
  expect(source).not.toContain("window.location.assign");
  expect(source).not.toContain("window.location.href");
  expect(source).not.toContain("location.reload");
});
