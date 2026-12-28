import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

const srcDir = path.join(import.meta.dir, "../src");

function read(rel: string) {
  return fs.readFileSync(path.join(srcDir, rel), "utf8");
}

describe("SAML SSO UI polish preserves contracts", () => {
  test("page keeps the organisation SSO route, hooks, and login constraints", () => {
    const src = read("pages/OrgSso.tsx");
    expect(src).toContain("Route: /organisation/sso");
    expect(src).toContain("useSamlProviders");
    expect(src).toContain("SamlProviderSheet");
    expect(src).toContain("useUpdateSamlProvider");
    expect(src).toContain("useDeleteSamlProvider");
    expect(src).toContain("useDownloadSpMetadata");
    expect(src).toContain("useStartSamlTestLogin");
    expect(src).toContain("Download SP metadata");
    expect(src).toContain("/login cannot pick among multiple enabled providers");
    expect(src).not.toMatch(/console\.(log|debug|info)\(/);
  });

  test("sheet still supports metadata XML and manual fields", () => {
    const src = read("components/SamlProviderSheet.tsx");
    expect(src).toContain("idp_metadata_xml");
    expect(src).toContain("entity_id");
    expect(src).toContain("sso_url");
    expect(src).toContain("certificate");
    expect(src).toContain("Metadata XML");
    expect(src).toContain("Manual fields");
  });
});
