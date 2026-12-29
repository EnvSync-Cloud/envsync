import { expect, test } from "bun:test";

import { canSubmitOtp, onboardCompleteUrl, otpDigits } from "@/lib/onboard-flow";

const DASHBOARD = "http://app.lvh.me:8001";

test("a code keeps its first six digits", () => {
  expect(otpDigits("12a34b56c78")).toBe("123456");
  expect(canSubmitOtp("12345")).toBe(false);
  expect(canSubmitOtp("123456")).toBe(true);
});

test("the way back to the dashboard carries the browser nonce", () => {
  expect(onboardCompleteUrl(`${DASHBOARD}/onboard/complete?sid=ob_1`, "nonce-1", DASHBOARD)).toBe(
    `${DASHBOARD}/onboard/complete?sid=ob_1&n=nonce-1`,
  );
});

test("the nonce never goes to another site or page", () => {
  for (const url of ["https://evil.example/onboard/complete?sid=ob_1", `${DASHBOARD}/login`]) {
    expect(() => onboardCompleteUrl(url, "nonce-1", DASHBOARD)).toThrow(
      "Sign-in link was not a dashboard onboarding URL.",
    );
  }
});
