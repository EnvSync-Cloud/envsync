function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function tokenHash(accessToken: string): Promise<string> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(accessToken)).then((digest) =>
    base64Url(new Uint8Array(digest)),
  );
}

let rememberedHash = "";

/** One-way hash of the access token. The token itself stays in the HttpOnly cookie. */
export function rememberTokenHash(value: string) {
  rememberedHash = value;
}

export function currentTokenHash() {
  return rememberedHash;
}

export function forgetTokenHash() {
  rememberedHash = "";
}

/** RFC 7638 thumbprint over crv, kty, x, and y. kid and alg are not included. */
export async function publicJwkThumbprint(jwk: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return base64Url(new Uint8Array(digest));
}

export async function signDpopProof(input: {
  privateKey: CryptoKey;
  publicJwk: JsonWebKey;
  method: string;
  url: string;
  accessTokenHash?: string;
  /** Thumbprint of the key DPoP-Bind will present. Set only on the current-key proof. */
  dpopJkt?: string;
  /** Thumbprint of the key the refresh token is already bound to. Set only on DPoP-Bind. */
  prevJkt?: string;
}): Promise<string> {
  const target = new URL(input.url);
  target.search = "";
  target.hash = "";
  const header = {
    typ: "dpop+jwt",
    alg: "ES256",
    jwk: { kty: "EC", crv: "P-256", x: input.publicJwk.x, y: input.publicJwk.y },
  };
  const claims: Record<string, unknown> = {
    htm: input.method.toUpperCase(),
    htu: target.toString(),
    iat: Math.floor(Date.now() / 1000),
    jti: crypto.randomUUID(),
  };
  if (input.accessTokenHash) claims.ath = input.accessTokenHash;
  if (input.dpopJkt) claims.dpop_jkt = input.dpopJkt;
  if (input.prevJkt) claims.prev_jkt = input.prevJkt;
  const signingInput = `${base64Url(new TextEncoder().encode(JSON.stringify(header)))}.${base64Url(new TextEncoder().encode(JSON.stringify(claims)))}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    input.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}
