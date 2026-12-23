import { describe, expect, test } from "bun:test";

import type { EnterpriseProvider } from "../src/api/types";
import {
  enterpriseProviderUi,
  extractKnownFieldValues,
  mergeFieldValuesIntoRecord,
  omitKnownFields,
  providerLogo,
} from "../src/lib/enterprise-provider-ui";

const CATALOG_IDS: EnterpriseProvider[] = [
  "github",
  "gitlab",
  "aws-ssm",
  "vercel",
  "google-secret-manager",
  "azure-key-vault",
  "aws-secrets-manager",
  "cloudflare-workers",
  "circleci",
  "jenkins",
  "azure-devops",
  "bitbucket",
  "travisci",
  "netlify",
  "railway",
  "fly-io",
  "render",
  "supabase",
  "digitalocean-app-platform",
  "azure-app-service",
  "codefresh",
  "deno-deploy",
  "harness",
  "hasura-cloud",
  "heroku",
  "laravel-forge",
  "qovery",
  "terraform-cloud",
];

const fields = enterpriseProviderUi.circleci.connectionAuthFields;

describe("CircleCI connection form storage", () => {
  test("stores a token reference separately from plain text fields", () => {
    expect(mergeFieldValuesIntoRecord(
      fields,
      { api_token: "  ci-token-reference  ", context_id: "  context-id  " },
      { api_token: "legacy-token", org_id: "legacy-context" },
    )).toEqual({
      api_token_secret_ref: "ci-token-reference",
      context_id: "context-id",
      org_id: "legacy-context",
    });
  });

  test("hydrates a saved secret reference in preference to a legacy token field", () => {
    expect(extractKnownFieldValues(
      { api_token: "legacy-token", api_token_secret_ref: "saved-reference", context_id: "ctx" },
      fields,
    )).toEqual({ api_token: "saved-reference", context_id: "ctx" });
    expect(extractKnownFieldValues({ api_token: "legacy-token" }, fields)).toEqual({
      api_token: "legacy-token",
      context_id: "",
    });
  });

  test("clears both representations of a removed token and preserves unrelated config", () => {
    const saved = {
      api_token: "legacy-token",
      api_token_secret_ref: "saved-reference",
      context_id: "ctx",
      org_id: "legacy-context",
    };
    expect(mergeFieldValuesIntoRecord(fields, { api_token: " ", context_id: "ctx" }, saved)).toEqual({
      context_id: "ctx",
      org_id: "legacy-context",
    });
    expect(omitKnownFields(saved, fields)).toEqual({ org_id: "legacy-context" });
  });
});

describe("provider UI catalog", () => {
  test("covers every enterprise provider id with a name and auth fields", () => {
    expect(Object.keys(enterpriseProviderUi).sort()).toEqual([...CATALOG_IDS].sort());
    for (const id of CATALOG_IDS) {
      const config = enterpriseProviderUi[id];
      expect(config.id).toBe(id);
      expect(config.name.trim().length).toBeGreaterThan(0);
      expect(config.connectionAuthFields.length).toBeGreaterThan(0);
      const filled = Object.fromEntries(
        config.connectionAuthFields.map((field) => [field.key, "value"]),
      );
      const stored = mergeFieldValuesIntoRecord(config.connectionAuthFields, filled);
      expect(Object.keys(stored).length).toBeGreaterThan(0);
    }
  });

  test("missing logos fall back in the dashboard rather than throwing", () => {
    expect(providerLogo("github")).toBe("/images/integrations/github-actions.svg");
    expect(providerLogo("harness")).toBeUndefined();
    expect(providerLogo("qovery")).toBeUndefined();
  });
});
