import { expect, test } from "bun:test";

import { canSubmitOtp, onboardCompleteUrl, otpDigits } from "@/helpers/onboard-flow";

test("otp helper keeps six digits", () => {
  expect(otpDigits("12a34b56c78")).toBe("123456");
  expect(canSubmitOtp("12345")).toBe(false);
  expect(canSubmitOtp("123456")).toBe(true);
});

test("complete URL carries the browser nonce", () => {
  expect(onboardCompleteUrl("http://app.lvh.me:8001/onboard/complete?sid=ob_1", "nonce-1")).toBe(
    "http://app.lvh.me:8001/onboard/complete?sid=ob_1&n=nonce-1",
  );
});
