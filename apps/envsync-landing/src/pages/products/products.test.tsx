import { expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server.js";
import { pathInGroup, productNav } from "@/nav";

(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = "0.0.0-test";

function htmlFor(path: string, node: ReactNode) {
  return renderToStaticMarkup(<StaticRouter location={path}>{node}</StaticRouter>);
}

test("product label opens the catalog and keeps the shortcuts", () => {
  expect(productNav.href).toBe("/products");
  expect(productNav.items[0]).toEqual({ label: "All products", href: "/products" });
  expect(pathInGroup("/products", productNav)).toBe(true);
  expect(pathInGroup("/product/secrets", productNav)).toBe(true);
  expect(pathInGroup("/oss/minikms", productNav)).toBe(false);
});

test("security stage names the change request and skips stock art", async () => {
  const { SecurityProduct } = await import("./SecurityProduct");
  const html = await htmlFor("/product/security", <SecurityProduct />);
  expect(html).toContain("cr_9f2a");
  expect(html).toContain("Apply");
  expect(html).not.toContain("/images/illustrations/");
});

test("certificates stage names a CSR signed with the real issue command", async () => {
  const { CertificatesProduct } = await import("./CertificatesProduct");
  const html = await htmlFor("/product/certificates", <CertificatesProduct />);
  expect(html).toContain("CSR");
  expect(html).toContain("envsync cert issue --cn billing-api");
  expect(html).not.toContain("sign-csr");
  expect(html).not.toContain("/images/illustrations/");
});

test("miniKMS stage requires the org session", async () => {
  const { MinikmsProduct } = await import("./MinikmsProduct");
  const html = await htmlFor("/oss/minikms", <MinikmsProduct />);
  expect(html).toContain("org session");
  expect(html).toContain("sealed for billing");
  expect(html).not.toContain("/images/illustrations/");
});

test("company and catalog pages do not use the illustration template", async () => {
  const { StartupsPage } = await import("./Companies");
  const { Catalog } = await import("./Catalog");
  const startups = await htmlFor("/companies/startups", <StartupsPage />);
  const catalog = await htmlFor("/products", <Catalog />);
  expect(startups).toContain("envsync pull --env staging");
  expect(startups).not.toContain("/images/illustrations/");
  expect(catalog).toContain("Secrets");
  expect(catalog).toContain("Access");
  expect(catalog).toContain('href="/oss/minikms"');
  expect(catalog).not.toContain("/images/illustrations/");
});
