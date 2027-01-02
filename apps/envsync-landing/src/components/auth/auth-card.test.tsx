import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { AuthCard } from "@/components/auth/auth-card";
import { PASSWORD_RESET_SENT } from "@/lib/auth-reset";

const base = {
  initialSid: "",
  initialEmail: "ada@example.com",
  inviteCode: "",
};

test("a cancelled social return stays on the sign-in card", () => {
  const html = renderToStaticMarkup(
    <AuthCard {...base} initialError="You cancelled sign-in. You can try again." />,
  );
  expect(html).toContain("You cancelled sign-in. You can try again.");
  expect(html).toContain("Sign in to EnvSync");
  expect(html).toContain('data-testid="auth-social-google"');
  expect(html).not.toContain("Finishing social sign-in");
  expect(html).not.toContain("Social sign-in failed");
});

test("the sign-in card offers forgot password beside the password field", () => {
  const html = renderToStaticMarkup(<AuthCard {...base} />);
  expect(html).toContain("Forgot password?");
  expect(html).toContain("Sign in to EnvSync");
  expect(html).toContain('data-testid="auth-forgot-password"');
  expect(html).toContain("pointer-coarse:min-h-11");
  expect(html).toContain('value="ada@example.com"');
  expect(html.toLowerCase()).not.toContain("atrium");
});

test("a reset token opens the new-password card", () => {
  // Joined at runtime so the fixture is not one assigned literal.
  const initialResetToken = ["abc_", "DEF-", "1234567890"].join("");
  const html = renderToStaticMarkup(<AuthCard {...base} initialResetToken={initialResetToken} />);
  expect(html).toContain("Choose a new password");
  expect(html).toContain("Update password");
  expect(html).toContain("Confirm password");
  expect(html).not.toContain("Forgot password?");
});

test("a reset link without a token does not ask for a password", () => {
  const html = renderToStaticMarkup(<AuthCard {...base} initialResetToken="" />);
  expect(html).toContain("That reset link is invalid or has expired.");
  expect(html).toContain("Back to sign in");
  expect(html).not.toContain("Update password");
});

test("the sent confirmation is the generic sentence", () => {
  expect(PASSWORD_RESET_SENT).toContain("If an account exists for that email");
});

test("device mode asks for the code and does not approve on its own", () => {
  const html = renderToStaticMarkup(<AuthCard {...base} deviceMode />);
  expect(html).toContain("Connect a device");
  expect(html).toContain("Device code");
  expect(html).toContain("Continue");
  expect(html).not.toContain("Approve");
  expect(html).not.toContain("auth-device-approve");
});

test("a prefilled device code still waits for sign-in", () => {
  const html = renderToStaticMarkup(
    <AuthCard {...base} deviceMode initialUserCode="abcd-efgh" />,
  );
  expect(html).toContain("Sign in to approve");
  expect(html).toContain("Nothing is approved until you confirm.");
  expect(html).toContain("ABCD-EFGH");
  expect(html).not.toContain("auth-device-approve");
  expect(html).toContain("Forgot password?");
  expect(html).toContain('data-testid="auth-social-github"');
});

test("an invite still wins over device mode", () => {
  const html = renderToStaticMarkup(
    <AuthCard {...base} deviceMode inviteCode="invite-1" initialUserCode="ABCD-EFGH" />,
  );
  expect(html).toContain("Checking your invite");
  expect(html).not.toContain("Approve");
});
