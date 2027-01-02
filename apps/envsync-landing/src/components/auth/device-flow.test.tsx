import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { DeviceDone, DeviceReview } from "@/components/auth/device-flow";

const scopes = [
  { name: "openid", label: "Sign in", description: "Know who you are", optional: false },
  {
    name: "token_vault",
    label: "Provide agent access to Token Vault",
    description: "Let this CLI read vault entries you approve.",
    optional: true,
  },
];

test("token vault starts unchecked and approval is a button, not a form submit", () => {
  const html = renderToStaticMarkup(
    <DeviceReview
      clientName="EnvSync CLI"
      email="ada@example.com"
      userCode="ABCD-EFGH"
      scopes={scopes}
      selected={[]}
      error={null}
      busy={false}
      onToggle={() => undefined}
      onApprove={() => undefined}
      onDeny={() => undefined}
      onCancel={() => undefined}
    />,
  );
  expect(html).toContain("Approve this device");
  expect(html).toContain("ada@example.com");
  expect(html).toContain('data-testid="auth-device-token-vault"');
  expect(html).toContain('type="checkbox"');
  expect(html).not.toContain("checked");
  expect(html).toContain('data-testid="auth-device-approve"');
  expect(html).toContain('type="button"');
  expect(html).not.toContain("<form");
});

test("the confirmation tells the person to return to the terminal", () => {
  const html = renderToStaticMarkup(<DeviceDone status="approved" />);
  expect(html).toContain("You can return to your terminal.");
  expect(html).toContain('data-testid="auth-device-done"');
});
