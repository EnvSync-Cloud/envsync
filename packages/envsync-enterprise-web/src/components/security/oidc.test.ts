import { describe, expect, test } from "bun:test";

import { CreateOidcProviderRequest } from "@envsync-cloud/envsync-ts-sdk";

import { audienceProblem, issuerProblem, sameIssuer, sources, subjectsProblem } from "./oidc";

test("offers every kind of source the API takes", () => {
  const types: string[] = Object.values(CreateOidcProviderRequest.provider_type);
  expect(sources.map((source) => source.value).sort()).toEqual(types.sort());
});

describe("who gets in", () => {
  test("has to be someone, but not everyone", () => {
    expect(subjectsProblem(" \n ")).toStartWith("Say who");
    expect(subjectsProblem("repo:acme/shop:*\n*")).toStartWith("That would let anyone in");
    expect(subjectsProblem("repo:acme/shop:*\n repo:acme/api:ref:refs/heads/main")).toBeNull();
  });
  test("can't keep the names from the example", () => {
    for (const { subjects, issuer, audience } of sources) {
      if (subjects) expect(subjectsProblem(subjects)).toStartWith("Put your own names");
      if (/[A-Z]{3}/.test(issuer)) expect(issuerProblem(issuer)).toStartWith("Put your own names");
      if (/\b(ORG|TEAM|ACCOUNT)\b/.test(audience)) {
        expect(audienceProblem(audience)).toStartWith("Put your own names");
      }
    }
  });
});

test("an audience is needed", () => {
  expect(audienceProblem(" ")).toStartWith("Your job asks");
  expect(audienceProblem("https://api.envsync.cloud")).toBeNull();
  expect(audienceProblem("api://AzureADTokenExchange")).toBeNull();
});

test("a slash at the end doesn't make another issuer", () => {
  expect(sameIssuer("https://gitlab.com/", " https://gitlab.com")).toBe(true);
  expect(sameIssuer("https://gitlab.com", "https://gitlab.example")).toBe(false);
});
