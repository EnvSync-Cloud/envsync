import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { AccessSurface } from "./AccessSurface";
import { CertificatesSurface } from "./CertificatesSurface";
import { EncryptionSurface } from "./EncryptionSurface";
import { MinikmsSurface } from "./MinikmsSurface";
import { SecretsSurface } from "./SecretsSurface";
import { SecuritySurface } from "./SecuritySurface";

test("secrets surface shows a protected production column", () => {
  const html = renderToStaticMarkup(<SecretsSurface />);
  expect(html).toContain("cr_9f2a");
  expect(html).toContain("envsync pull --env staging");
  expect(html).not.toContain("/images/illustrations/");
});

test("security surface is a change request and a rollback", () => {
  const html = renderToStaticMarkup(<SecuritySurface />);
  expect(html).toContain("cr_9f2a");
  expect(html).toContain("Apply");
  expect(html).toContain("Reject");
  expect(html).toContain("Roll back to yesterday");
});

test("certificates surface distinguishes a CSR", () => {
  const html = renderToStaticMarkup(<CertificatesSurface />);
  expect(html).toContain("CSR");
  expect(html).toContain("Private key stayed on the box");
});

test("access surface omits a production value for a narrower role", () => {
  const html = renderToStaticMarkup(<AccessSurface />);
  expect(html).toContain("OpenFGA");
  expect(html).toContain("cannot see production");
});

test("minikms surface does not show key material", () => {
  const html = renderToStaticMarkup(<MinikmsSurface />);
  expect(html).toContain("org session");
  expect(html).not.toContain("BEGIN ");
});

test("encryption surface names three states of one secret", () => {
  const html = renderToStaticMarkup(<EncryptionSurface />);
  expect(html).toContain("DATABASE_URL");
  expect(html).toContain("envelope");
  expect(html).toContain("wrapped");
  expect(html).toContain("TLS");
});
