import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ConnectorLogo } from "./ConnectorLogo";
import {
  connectorLogoMode,
  connectorMonogramLetters,
  parseConnectorLogoUrlInput,
} from "@/lib/connector-logo";

describe("ConnectorLogo", () => {
  test("renders a bundled logo as an img", () => {
    const html = renderToStaticMarkup(
      createElement(ConnectorLogo, { name: "GitHub", logoUrl: "/logos/connectors/github.svg", size: "md" }),
    );
    expect(html).toContain('data-testid="connector-logo"');
    expect(html).toContain('data-logo-mode="image"');
    expect(html).toContain('src="/logos/connectors/github.svg"');
    expect(html).toContain("no-referrer");
    expect(html).toContain('alt=""');
    expect(html).toContain("aria-hidden");
    expect(html).not.toContain("dangerouslySetInnerHTML");
    expect(html).not.toContain("<svg");
  });

  test("missing logo_url falls back to a monogram", () => {
    const html = renderToStaticMarkup(createElement(ConnectorLogo, { name: "Firecrawl" }));
    expect(html).toContain('data-logo-mode="monogram"');
    expect(html).toContain('data-testid="connector-monogram"');
    expect(html).toContain("FI");
    expect(html).not.toContain("<img");
  });

  test("onError switches the display mode to monogram", () => {
    expect(connectorLogoMode("/logos/connectors/github.svg", false)).toBe("image");
    expect(connectorLogoMode("/logos/connectors/github.svg", true)).toBe("monogram");
    expect(connectorLogoMode(null, false)).toBe("monogram");
    expect(connectorMonogramLetters("GitHub")).toBe("GH");
    expect(connectorMonogramLetters("OpenAI Docs")).toBe("OA");
  });

  test("custom logo URL validation mirrors the server rules", () => {
    expect(parseConnectorLogoUrlInput("")).toEqual({ ok: true, value: null });
    expect(parseConnectorLogoUrlInput("   ")).toEqual({ ok: true, value: null });
    expect(parseConnectorLogoUrlInput("/logos/connectors/github.svg")).toEqual({
      ok: true,
      value: "/logos/connectors/github.svg",
    });
    expect(parseConnectorLogoUrlInput("https://cdn.example.com/logo.svg")).toEqual({
      ok: true,
      value: "https://cdn.example.com/logo.svg",
    });
    expect(parseConnectorLogoUrlInput("https://cdn.example.com/logo%3Fv2.svg")).toEqual({
      ok: true,
      value: "https://cdn.example.com/logo%3Fv2.svg",
    });
    expect(parseConnectorLogoUrlInput("https://cdn.example.com/foo+bar.svg")).toEqual({
      ok: true,
      value: "https://cdn.example.com/foo+bar.svg",
    });
    for (const value of [
      "http://cdn.example.com/logo.svg",
      "javascript:alert(1)",
      "data:image/svg+xml,<svg></svg>",
      "blob:https://example.com/1",
      "//cdn.example.com/logo.svg",
      "https://user:pass@cdn.example.com/logo.svg",
      "/logos/connectors/GITHUB.svg",
    ]) {
      expect(parseConnectorLogoUrlInput(value).ok).toBe(false);
    }
  });
});
