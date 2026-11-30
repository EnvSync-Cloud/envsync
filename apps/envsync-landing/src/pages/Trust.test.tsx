import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server.js";

import { TrustPage } from "./TrustPage";

test("trust page states that EnvSync holds no compliance certificate", () => {
  const html = renderToStaticMarkup(
    <StaticRouter location="/trust">
      <TrustPage />
    </StaticRouter>,
  );
  expect(html).toContain("EnvSync does not hold a");
  expect(html).toContain(">SOC 2</span>");
  expect(html).toContain(">ISO 27001</span>");
  expect(html).toContain("underline");
  expect(html).not.toContain("SOC 2 certified");
  expect(html).not.toContain("ISO 27001 certified");
  expect(html).toContain("SOC 2");
  expect(html).toContain("GDPR");
  expect(html).toContain("Pending");
  expect(html).toContain("Cloudflare");
  expect(html).toContain("NetCup");
  expect(html).toContain("AWS");
  expect(html).toContain("GitHub");
  expect(html).toContain("PostHog");
  expect(html).toContain("/images/integrations/posthog.svg");
  expect(html).toContain("bg-white");
  expect(html).toContain("/images/integrations/cloudflare.svg");
  expect(html).toContain("/images/integrations/netcup.svg");
  expect(html).toContain("/images/integrations/aws.svg");
  expect(html).toContain("/images/integrations/github.svg");
  expect(html).toContain("Help us to be compliant !!");
  expect(html).toContain("mailto:invest@envsync.cloud?subject=We%20want%20to%20help%20you%20with%20...");
  expect(html).toContain('href="/product/security"');
});
