import { expect, test } from "bun:test";
import { createHash, createPublicKey, verify } from "node:crypto";

import { newSigningKey, signProof } from "./proof.server";

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

test("a proof is signed for one address, method and token", () => {
  const key = newSigningKey();
  const proof = signProof({
    key,
    method: "post",
    url: "https://api.example/api/app?page=2#top",
    accessToken: "token",
  });
  const [head, claims, signature] = proof.split(".") as [string, string, string];
  const { jwk, ...header } = decode(head);
  expect(header).toEqual({ typ: "dpop+jwt", alg: "ES256" });
  expect(jwk).toEqual({ kty: "EC", crv: "P-256", x: key.x, y: key.y });
  expect(decode(claims)).toMatchObject({
    htm: "POST",
    htu: "https://api.example/api/app",
    ath: createHash("sha256").update("token").digest("base64url"),
  });
  const valid = verify(
    "sha256",
    Buffer.from(`${head}.${claims}`),
    { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
  expect(valid).toBe(true);
});

test("no two proofs share an ID", () => {
  const input = { key: newSigningKey(), method: "GET", url: "https://api.example/" };
  const id = () => decode(signProof(input).split(".")[1]!).jti;
  expect(id()).not.toBe(id());
});
