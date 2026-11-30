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
  expect(html).toContain("EnvSync does not hold a SOC 2, ISO 27001, or similar certificate.");
  expect(html).not.toContain("SOC 2 certified");
  expect(html).not.toContain("ISO 27001 certified");
  expect(html).toContain('href="/product/security"');
});
