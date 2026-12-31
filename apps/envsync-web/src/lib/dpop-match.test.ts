import { expect, test } from "bun:test";

import { takeMatchingProof } from "./dpop-match";

function jwt(claims: object): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${part({ alg: "ES256", typ: "dpop+jwt" })}.${part(claims)}.sig`;
}

const auth = jwt({ htm: "GET", htu: "http://api.localhost:4000/api/auth/me?unused=1" });
const permission = jwt({ htm: "GET", htu: "http://api.localhost:4000/api/permission/me" });

test("a later proof is used when its request finishes first", () => {
  const used = new Set<number>();
  const proofs = [auth, permission];
  expect(takeMatchingProof(proofs, used, "GET", "http://api.localhost:4000/api/permission/me")).toBe(permission);
  expect(takeMatchingProof(proofs, used, "GET", "http://api.localhost:4000/api/auth/me")).toBe(auth);
  expect(takeMatchingProof(proofs, used, "GET", "http://api.localhost:4000/api/auth/me")).toBeNull();
});

test("a proof for one URL is not attached to another", () => {
  const used = new Set<number>();
  expect(takeMatchingProof([auth], used, "GET", "http://api.localhost:4000/api/app")).toBeNull();
  expect(used.size).toBe(0);
});
