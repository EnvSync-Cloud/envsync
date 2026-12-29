import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { OnboardSession } from "@/components/onboarding/onboard-session";

test("without a session it points to the CLI", () => {
  const html = renderToStaticMarkup(<OnboardSession sessionId="" emailHint="" />);
  expect(html).toContain("needs a session");
  expect(html).toContain("envsync onboard");
});

test("with a session it asks for an email, never a password", () => {
  const html = renderToStaticMarkup(
    <OnboardSession sessionId="ob_1" emailHint="ada@example.com" />,
  );
  expect(html).toContain('id="email"');
  expect(html).toContain('value="ada@example.com"');
  expect(html).toContain("Send code");
  expect(html).not.toContain('type="password"');
});
