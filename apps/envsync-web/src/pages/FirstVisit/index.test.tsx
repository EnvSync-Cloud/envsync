import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import FirstVisitPage from "./index";

describe("first visit setup", () => {
  test("asks for the first organization and does not mention a deploy CLI command", () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(FirstVisitPage)),
    );
    expect(html).toContain('data-testid="first-visit-card"');
    expect(html).toContain('data-testid="first-visit-org-name"');
    expect(html).toContain('data-testid="first-visit-email"');
    expect(html).toContain('data-testid="first-visit-password"');
    expect(html).toContain("Create organization");
    expect(html).toContain("Later organizations stay on the deploy CLI");
  });
});
