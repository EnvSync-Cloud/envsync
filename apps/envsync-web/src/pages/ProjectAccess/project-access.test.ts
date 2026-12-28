import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const pageSource = readFileSync(join(import.meta.dir, "index.tsx"), "utf8");
const permissionsSource = readFileSync(
  join(import.meta.dir, "../../api/permissions.api.ts"),
  "utf8",
);

test("Project Access wires env-type grant, revoke, and list through existing permission routes", () => {
  expect(permissionsSource).toContain("/api/permission/env_type/${envTypeId}/grants");
  expect(permissionsSource).toContain("/api/permission/env_type/${envTypeId}/grant");
  expect(permissionsSource).toContain("/api/permission/env_type/${envTypeId}/revoke");
  expect(permissionsSource).toContain("getEnvTypeGrants: useEnvTypeGrants");
  expect(permissionsSource).toContain("grantEnvTypeAccess: useGrantEnvTypeAccess");
  expect(permissionsSource).toContain("revokeEnvTypeAccess: useRevokeEnvTypeAccess");

  expect(pageSource).toContain("getEnvTypeGrants");
  expect(pageSource).toContain("grantEnvTypeAccess");
  expect(pageSource).toContain("revokeEnvTypeAccess");
  expect(pageSource).toContain("project-access-tab-environments");
  expect(pageSource).toContain("project-access-panel-environments");
  expect(pageSource).toContain("can_manage_apps");
  expect(pageSource).toContain("disabled={!canManage || !subjectId || !envTypeId}");
  expect(pageSource).toContain("sdk.applications.getApp(appId)");
});
