import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const pages = path.join(import.meta.dir, "../src/pages");

function readPage(name: string) {
  return fs.readFileSync(path.join(pages, name), "utf8");
}

describe("Cut 3 operator surface copy", () => {
  test("egress page lists, adds, removes, and explains EGRESS_HOST_BLOCKED plus step-up", () => {
    const src = readPage("OrgEgressAllowlist.tsx");
    expect(src).toContain("useEgressAllowlist");
    expect(src).toContain("useAddEgressHost");
    expect(src).toContain("useRemoveEgressHost");
    expect(src).toContain("EGRESS_HOST_BLOCKED");
    expect(src).toContain("StepUpNotice");
    expect(src).toContain("stepUpUrlFromEnterpriseError");
    expect(src).not.toMatch(/console\.(log|debug|info)\(/);
  });

  test("vault access policy page is CRUD and distinct from machine-identity policies", () => {
    const src = readPage("OrgVaultAccessPolicies.tsx");
    expect(src).toContain("useCreateVaultAccessPolicy");
    expect(src).toContain("useUpdateVaultAccessPolicy");
    expect(src).toContain("useDeleteVaultAccessPolicy");
    expect(src).toMatch(/machine-identity policies/);
  });

  test("ACME EAB page creates and lists keys and does not persist the HMAC beyond create", () => {
    const src = readPage("OrgAcmeEab.tsx");
    expect(src).toContain("useCreateAcmeEab");
    expect(src).toContain("useAcmeEabKeys");
    expect(src).toContain("skip RFC 8555 challenges");
    expect(src).toContain("hmac_key");
    expect(src).toContain("useAcmeCertificates");
    expect(src).toContain("useRevokeAcmeCertificate");
    expect(src).toContain("Revoke");
    expect(src).toContain("directory revokeCert");
    expect(src).not.toContain("Certificate revocation is not offered.");
    expect(src).not.toMatch(/bg-amber-50/);
    expect(src).not.toMatch(/text-amber-950/);
    expect(src).not.toMatch(/localStorage/);
    expect(src).not.toMatch(/console\.(log|debug|info)\(/);
  });

  test("log forwarding page can enable, disable, and send a test event", () => {
    const src = readPage("OrgLogForwarding.tsx");
    expect(src).toContain("useUpdateLogForwardingConfig");
    expect(src).toContain("useTestLogForwardingConfig");
    expect(src).toContain("enabled: next");
    expect(src).toContain("Send test");
  });

  test("license page lists control flags as hosted overlays", () => {
    const src = readPage("LicenseSettings.tsx");
    expect(src).toContain("CONTROL_FLAG_IDS");
    expect(src).toContain("HOSTED_CONTROL_FLAG_NOTE");
    expect(src).toContain("license-control-flags");
    expect(src).not.toContain("OIDC SSO");
  });

  test("rotation page keeps hidden stub engines unregistered and offers MongoDB", () => {
    const src = readPage("OrgRotation.tsx");
    expect(src).toContain("Hidden stub engines are not offered.");
    expect(src).toContain("mongodb");
    expect(src).toContain("/projects/rotation");
    expect(src).toContain("environmentTypes.getEnvTypes()");
    expect(src).not.toContain("gcp-mysql");
    expect(src).not.toContain("sendgrid");
    expect(src).not.toContain("twilio");
    expect(src).not.toContain("azure-sp");
  });
});
