import "@tanstack/react-start/server-only";
import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign } from "node:crypto";

export type SigningKey = { kty: "EC"; crv: "P-256"; x: string; y: string; d: string };

export function newSigningKey(): SigningKey {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y, d } = privateKey.export({ format: "jwk" });
  return { kty: "EC", crv: "P-256", x: x!, y: y!, d: d! };
}

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** One proof for one request. The API refuses a proof it has seen before. */
export function signProof(input: {
  key: SigningKey;
  method: string;
  url: string;
  accessToken?: string;
}) {
  const { kty, crv, x, y } = input.key;
  const url = new URL(input.url);
  url.search = "";
  url.hash = "";
  const head = encode({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } });
  const claims = encode({
    htm: input.method.toUpperCase(),
    htu: url.toString(),
    iat: Math.floor(Date.now() / 1000),
    jti: randomUUID(),
    ...(input.accessToken && {
      ath: createHash("sha256").update(input.accessToken).digest("base64url"),
    }),
  });
  const signature = sign("sha256", Buffer.from(`${head}.${claims}`), {
    key: createPrivateKey({ key: input.key, format: "jwk" }),
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${claims}.${signature.toString("base64url")}`;
}
