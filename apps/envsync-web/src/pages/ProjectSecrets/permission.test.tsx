import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ProjectSecretsPermission } from "./permission";
import { isVaultScopeDenied } from "./permission-state";

const ABSENT_SENTINEL = "cln203-vault-scope-sentinel";

describe("project secrets permission", () => {
  test("denied secrets are a permission state", async () => {
    const html = renderToStaticMarkup(
      createElement(ProjectSecretsPermission, { appId: "app-b" }),
    );
    expect(html).toContain('data-state="permission"');
    expect(html).toContain('data-testid="project-secrets-permission"');
    expect(html).toContain('href="/projects/app-b/access"');
    expect(html).toContain("Project access");
    expect(html).not.toContain("EnvironmentVariablesTable");
    expect(html).not.toContain(ABSENT_SENTINEL);

    expect(isVaultScopeDenied({ body: { code: "VAULT_SCOPE_DENIED" } })).toBe(true);
    expect(isVaultScopeDenied({ code: "VAULT_SCOPE_DENIED" })).toBe(true);
    expect(isVaultScopeDenied({ body: { code: "FORBIDDEN" } })).toBe(false);
    expect(isVaultScopeDenied(new Error("empty"))).toBe(false);

    const page = await Bun.file(new URL("./index.tsx", import.meta.url)).text();
    expect(page).toContain("isVaultScopeDenied(error)");
    expect(page).toContain("<ProjectSecretsPermission appId={appId} />");
    expect(page.indexOf("isVaultScopeDenied(error)")).toBeLessThan(
      page.indexOf("<ProjectEnvironmentsErrorPage"),
    );
  });
});
