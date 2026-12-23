import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server.js";

import { canSubmitOtp, onboardCompleteUrl, otpDigits } from "@/helpers/onboard-flow";

(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = "0.0.0-test";

function htmlFor(path: string, node: ReactNode) {
  return renderToStaticMarkup(<StaticRouter location={path}>{node}</StaticRouter>);
}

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

test("complete URL rejects a different origin", () => {
  expect(() => onboardCompleteUrl("https://evil.example/onboard/complete?sid=ob_1", "nonce-1")).toThrow(
    "Sign-in link was not a dashboard onboarding URL.",
  );
});

test("/onboard without a session tells the user to run the CLI", async () => {
  const { default: Onboard } = await import("./Onboard");
  const html = htmlFor("/onboard", <Onboard />);
  expect(html).toContain("envsync onboard");
  expect(html).toContain("needs a session");
  expect(html).not.toContain("envsync sync");
});

test("/onboard with sid shows email signup, not a password field", async () => {
  const { default: Onboard } = await import("./Onboard");
  const html = htmlFor("/onboard?sid=ob_1&email=ada%40example.com", <Onboard />);
  expect(html).toContain("id=\"email\"");
  expect(html).toContain("Send code");
  expect(html).not.toContain("type=\"password\"");
  expect(html).not.toMatch(/doppler|infisical|1password/i);
});
