import { describe, expect, mock, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";

mock.module("lucide-react", () => ({
  Fingerprint: () => null,
  KeyRound: () => null,
  Link2: () => null,
  LockKeyhole: () => null,
  Workflow: () => null,
  ScrollText: () => null,
  Database: () => null,
  Globe: () => null,
  Shield: () => null,
  FileKey: () => null,
  RotateCw: () => null,
}));

const pkgRoot = path.join(import.meta.dir, "..");
const srcRoot = path.join(pkgRoot, "src");

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("envsync-enterprise-web package boundary (Phase 5b)", () => {
  test("exports enterpriseWebModules", async () => {
    const mod = await import("../src/index.ts");
    expect(Array.isArray(mod.enterpriseWebModules)).toBe(true);
    expect(mod.enterpriseWebModules.map(module => module.name)).toEqual([
      "enterprise-integrations",
      "enterprise-license",
      "enterprise-sso",
      "enterprise-oidc",
      "enterprise-log-forwarding",
      "enterprise-rotation",
      "enterprise-dynamic-secrets",
      "enterprise-kms",
      "enterprise-acme",
    ]);
    const byName = Object.fromEntries(mod.enterpriseWebModules.map(module => [module.name, module]));
    expect(byName["enterprise-integrations"].requiredFeature).toBe("integrations");
    expect(byName["enterprise-license"].requiredFeature).toBeUndefined();
    expect(byName["enterprise-sso"].requiredFeature).toBe("saml");
    expect(byName["enterprise-oidc"].requiredFeature).toBe("oidc");
    expect(byName["enterprise-log-forwarding"].requiredFeature).toBe("log_forwarding");
    expect(byName["enterprise-rotation"].requiredFeature).toBe("rotation");
    expect(byName["enterprise-dynamic-secrets"].requiredFeature).toBe("dynamic_secrets");
    expect(byName["enterprise-kms"].requiredFeature).toBe("kms");
    expect(byName["enterprise-acme"].requiredFeature).toBeUndefined();
    const integrationIds = byName["enterprise-integrations"].routes.map(r => r.id);
    expect(integrationIds).toContain("organisation-integrations");
    expect(integrationIds).toContain("organisation-sync");
    expect(integrationIds).not.toContain("organisation-license");
    expect(byName["enterprise-license"].routes.map(r => r.id)).toContain("organisation-license");
    expect(byName["enterprise-sso"].routes.map(r => r.id)).toContain("organisation-sso");
    expect(byName["enterprise-oidc"].routes.map(r => r.id)).toContain("organisation-oidc");
    expect(byName["enterprise-log-forwarding"].routes.map(r => r.id)).toContain("organisation-log-forwarding");
    expect(byName["enterprise-rotation"].routes.map(r => r.id)).toContain("organisation-rotation");
    expect(byName["enterprise-rotation"].routes.find(r => r.id === "organisation-rotation")?.path).toBe("projects/rotation");
    expect(byName["enterprise-rotation"].routes.find(r => r.id === "applications-rotation")?.redirectTo).toBe("/projects/rotation");
    expect(byName["enterprise-rotation"].projectSettingsTabs ?? []).toEqual([]);
    expect(byName["enterprise-dynamic-secrets"].routes.map(r => r.id)).toContain("organisation-dynamic-secrets");
    expect(byName["enterprise-dynamic-secrets"].routes.find(r => r.id === "organisation-dynamic-secrets")?.path).toBe("projects/dynamic-secrets");
    expect(byName["enterprise-dynamic-secrets"].routes.find(r => r.id === "applications-dynamic-secrets")?.redirectTo).toBe("/projects/dynamic-secrets");
    expect(byName["enterprise-dynamic-secrets"].routes.find(r => r.id === "organisation-dynamic-secrets-legacy")?.redirectTo).toBe("/projects/dynamic-secrets");
    expect(byName["enterprise-dynamic-secrets"].projectSettingsTabs ?? []).toEqual([]);
    expect(byName["enterprise-kms"].routes.map(r => r.id)).toContain("organisation-keys");
    expect(byName["enterprise-dynamic-secrets"].routes.map(r => r.id)).toContain("organisation-egress-allowlist");
    expect(byName["enterprise-dynamic-secrets"].routes.map(r => r.id)).toContain("organisation-vault-access-policies");
    expect(byName["enterprise-acme"].routes.map(r => r.id)).toContain("organisation-acme");
  });

  test("source lives in package (integrations + license + sync + sso + keys pages present)", () => {
    expect(fs.existsSync(path.join(srcRoot, "pages/ProjectIntegrations.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgIntegrations.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/LicenseSettings.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/SyncOperations.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgSso.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgOidc.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgLogForwarding.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgRotation.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgDynamicSecrets.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/KeyManagement.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgEgressAllowlist.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgVaultAccessPolicies.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "pages/OrgAcmeEab.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(srcRoot, "modules.ts"))).toBe(true);
  });

  test("nav exposes Enterprise group with license, sync, SSO, and keys", async () => {
    const mod = await import("../src/index.ts");
    const nav = mod.enterpriseWebModules.flatMap(module =>
      module.navGroups.flatMap(g => g.items.map(i => i.id)),
    );
    expect(nav).toContain("organisation-license");
    expect(nav).toContain("organisation-sync");
    expect(nav).toContain("organisation-integrations");
    expect(nav).toContain("organisation-sso");
    expect(nav).toContain("organisation-oidc");
    expect(nav).toContain("organisation-log-forwarding");
    expect(nav).toContain("organisation-rotation");
    expect(nav).toContain("organisation-dynamic-secrets");
    const rotationHref = mod.enterpriseWebModules
      .flatMap(module => module.navGroups.flatMap(g => g.items))
      .find(item => item.id === "organisation-rotation")?.href;
    const dynHref = mod.enterpriseWebModules
      .flatMap(module => module.navGroups.flatMap(g => g.items))
      .find(item => item.id === "organisation-dynamic-secrets")?.href;
    expect(rotationHref).toBe("/projects/rotation");
    expect(dynHref).toBe("/projects/dynamic-secrets");
    expect(nav).toContain("organisation-keys");
    expect(nav).toContain("organisation-egress-allowlist");
    expect(nav).toContain("organisation-vault-access-policies");
    expect(nav).toContain("organisation-acme");
  });

  test("SSO scope is admin/master and requires saml", async () => {
    const mod = await import("../src/index.ts");
    const rule = Object.fromEntries(
      mod.enterpriseWebModules.flatMap(module => Object.entries(module.scopeRules ?? {})),
    )["organisation-sso"];
    expect(rule).toBeTypeOf("function");
    const entitledAdmin = { role: { is_admin: true, is_master: false }, features: ["saml"] };
    const entitledEditor = { role: { is_admin: false, is_master: false }, features: ["saml"] };
    const unentitledAdmin = { role: { is_admin: true, is_master: false }, features: ["integrations"] };
    expect(rule(entitledAdmin as never)).toBe(true);
    expect(rule(entitledEditor as never)).toBe(false);
    expect(rule(unentitledAdmin as never)).toBe(false);
  });

  test("rotation and dynamic-secrets scopes require admin plus feature", async () => {
    const mod = await import("../src/index.ts");
    const rules = Object.fromEntries(
      mod.enterpriseWebModules.flatMap(module => Object.entries(module.scopeRules ?? {})),
    );
    const rotation = rules["organisation-rotation"];
    const orgDyn = rules["organisation-dynamic-secrets"];
    const admin = { role: { is_admin: true, is_master: false }, features: ["rotation", "dynamic_secrets"] };
    const editor = { role: { is_admin: false, is_master: false, can_edit: true }, features: ["rotation", "dynamic_secrets"] };
    expect(rotation(admin as never)).toBe(true);
    expect(rotation(editor as never)).toBe(false);
    expect(orgDyn(admin as never)).toBe(true);
    expect(orgDyn(editor as never)).toBe(false);
  });

  test("OIDC and log-forwarding scopes require admin plus feature", async () => {
    const mod = await import("../src/index.ts");
    const rules = Object.fromEntries(
      mod.enterpriseWebModules.flatMap(module => Object.entries(module.scopeRules ?? {})),
    );
    const oidc = rules["organisation-oidc"];
    const forwarding = rules["organisation-log-forwarding"];
    expect(oidc({ role: { is_admin: true, is_master: false }, features: ["oidc"] } as never)).toBe(true);
    expect(oidc({ role: { is_admin: false, is_master: false }, features: ["oidc"] } as never)).toBe(false);
    expect(forwarding({ role: { is_admin: true, is_master: false }, features: ["log_forwarding"] } as never)).toBe(true);
    expect(forwarding({ role: { is_admin: true, is_master: false }, features: ["oidc"] } as never)).toBe(false);
  });

  test("egress and vault-access-policy scopes require admin plus dynamic_secrets", async () => {
    const mod = await import("../src/index.ts");
    const rules = Object.fromEntries(
      mod.enterpriseWebModules.flatMap(module => Object.entries(module.scopeRules ?? {})),
    );
    const egress = rules["organisation-egress-allowlist"];
    const vault = rules["organisation-vault-access-policies"];
    const admin = { role: { is_admin: true, is_master: false }, features: ["dynamic_secrets"] };
    const editor = { role: { is_admin: false, is_master: false }, features: ["dynamic_secrets"] };
    expect(egress(admin as never)).toBe(true);
    expect(egress(editor as never)).toBe(false);
    expect(vault(admin as never)).toBe(true);
    expect(vault({ role: { is_admin: true, is_master: false }, features: ["kms"] } as never)).toBe(false);
  });

  test("ACME scope is admin plus certificates plan limit", async () => {
    const mod = await import("../src/index.ts");
    const rule = Object.fromEntries(
      mod.enterpriseWebModules.flatMap(module => Object.entries(module.scopeRules ?? {})),
    )["organisation-acme"];
    expect(rule({ role: { is_admin: true, is_master: false } } as never)).toBe(true);
    expect(rule({ role: { is_admin: true, is_master: false }, plan_limits: { certificates: true } } as never)).toBe(true);
    expect(rule({ role: { is_admin: true, is_master: false }, plan_limits: { certificates: false } } as never)).toBe(false);
    expect(rule({ role: { is_admin: false, is_master: false }, plan_limits: { certificates: true } } as never)).toBe(false);
  });

  test("keys scope is admin/master and requires kms", async () => {
    const mod = await import("../src/index.ts");
    const rule = Object.fromEntries(
      mod.enterpriseWebModules.flatMap(module => Object.entries(module.scopeRules ?? {})),
    )["organisation-keys"];
    expect(rule).toBeTypeOf("function");
    const entitledAdmin = { role: { is_admin: true, is_master: false }, features: ["kms"] };
    const entitledEditor = { role: { is_admin: false, is_master: false }, features: ["kms"] };
    const unentitledAdmin = { role: { is_admin: true, is_master: false }, features: ["integrations"] };
    expect(rule(entitledAdmin as never)).toBe(true);
    expect(rule(entitledEditor as never)).toBe(false);
    expect(rule(unentitledAdmin as never)).toBe(false);
  });

  test("org UI never wires platform break-glass", () => {
    const files = listFiles(srcRoot);
    const offenders = files.filter((file) => {
      const text = fs.readFileSync(file, "utf8");
      return /breakGlassDetachOrgKms|break-glass-detach|X-EnvSync-Platform-Token/.test(text);
    }).map((file) => path.relative(pkgRoot, file));
    expect(offenders).toEqual([]);
  });

  test("pages import shell chrome via @shell, not apps/envsync-web relative paths", () => {
    const files = listFiles(srcRoot);
    const relativePiggyback = /from\s+["']\.\.\/\.\.\/\.\.\/apps\/envsync-web/;
    const offenders: string[] = [];
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");
      if (relativePiggyback.test(text)) {
        offenders.push(path.relative(pkgRoot, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  test("has proprietary LICENSE", () => {
    const license = fs.readFileSync(path.join(pkgRoot, "LICENSE"), "utf8");
    expect(license).toMatch(/proprietary|Enterprise License/i);
  });
});
