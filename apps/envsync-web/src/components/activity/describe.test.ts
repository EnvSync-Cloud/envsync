import { describe, expect, test } from "bun:test";

import { categoryOf, detailsOf, phraseOf, projectOf, subjectOf } from "./describe";

describe("phraseOf", () => {
  test.each([
    ["app_created", "Created application"],
    ["env_updated", "Updated variable"],
    ["envs_viewed", "Viewed variables"],
    ["env_type_deleted", "Deleted environment type"],
    ["env_types_viewed", "Viewed environment types"],
    ["env_variable_timeline_viewed", "Viewed variable timeline"],
    ["secrets_batch_deleted", "Deleted multiple secrets"],
    ["secrets_rollback_pit", "Rolled back secrets to a snapshot"],
    ["env_variable_rollback_timestamp", "Rolled back variable to an earlier moment"],
    ["user_invite_created", "Created user invitation"],
    ["apikey_regenerated", "Regenerated API key"],
    ["service_token_deleted", "Revoked service token"],
    ["enterprise_org_secret_created", "Created organization secret"],
    ["enterprise_provider_connection_created", "Created provider connection"],
    ["gpg_key_rotated", "Rotated GPG key"],
    ["certs_viewed", "Viewed certificates"],
    ["ai_gateway_policy_updated", "Updated AI gateway policy"],
    ["something_new", "Something new"],
  ])("%s", (action, words) => expect(phraseOf(action)).toBe(words));
});

test("categoryOf", () => {
  const actions = ["app_created", "envs_batch_updated", "cert_revoked", "users_retrieved", "passkey_deleted", "cli_command_executed", "get_audit_logs"];
  expect(actions.map(categoryOf)).toEqual(["create", "update", "delete", "view", "auth", "cli", "view"]);
});

const projects = [{ id: "p1", name: "Shop", environments: [{ id: "e1", name: "Development" }] }];
const people = [{ id: "u1", name: "Ann" }];
const words = (details: Record<string, unknown>, message = "") =>
  detailsOf(subjectOf(details, message), { projects, people });

describe("detailsOf", () => {
  test("names the key and its environment", () => {
    expect(words({ key: "DATABASE_URL", app_id: "p1", env_type_id: "e1" })).toBe("DATABASE_URL in Development");
    expect(words({ keys: ["A", "B"], env_type_id: "e1" })).toBe("A, B in Development");
    expect(words({ env_type_id: "e1" })).toBe("in Development");
  });

  test("doesn't say an environment is in itself", () => {
    expect(words({ name: "Development", env_type_id: "e1" })).toBe("Development");
  });

  test("says who got what", () => {
    expect(words({ subject_id: "u1", subject_type: "user", relation: "editor" })).toBe("Ann as editor");
    expect(words({ subject_id: "t1", subject_type: "team", relation: "viewer" })).toBe("A team as viewer");
  });

  test("takes a name from the sentence, but never an ID", () => {
    expect(words({}, "Environment type QA deleted.")).toBe("QA");
    expect(words({}, "Leaf certificate issued: shop.example")).toBe("shop.example");
    expect(words({}, "Change request approved: 9fee68e0-e1da-489c-86d4-36b62a7eae6c")).toBe("");
  });
});

test("projectOf finds the project of an environment", () => {
  expect(projectOf({ envId: "e1" }, projects)).toBe("Shop");
  expect(projectOf({ projectId: "gone" }, projects)).toBe("gone");
  expect(projectOf({}, projects)).toBeUndefined();
});
