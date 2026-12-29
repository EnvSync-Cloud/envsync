import { describe, expect, test } from "bun:test";

import { b64urlToBuf, bufToB64url, decodeCreateOptions, encodeAttestation } from "./webauthn";

describe("webauthn helpers", () => {
  test("round-trips base64url buffers", () => {
    const bytes = new Uint8Array([1, 2, 3, 250, 255]);
    const encoded = bufToB64url(bytes.buffer);
    expect(encoded).not.toContain("+");
    expect(encoded).not.toContain("/");
    expect(encoded).not.toContain("=");
    expect(new Uint8Array(b64urlToBuf(encoded))).toEqual(bytes);
  });

  test("decodes create options challenge and user id", () => {
    const options = decodeCreateOptions({
      rp: { id: "lvh.me", name: "EnvSync" },
      user: { id: "dGVzdA", name: "ada", displayName: "Ada" },
      challenge: "Y2hhbGxlbmdl",
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      excludeCredentials: [{ id: "Y3JlZA", type: "public-key" }],
    });
    expect(new TextDecoder().decode(options.challenge)).toBe("challenge");
    expect(new TextDecoder().decode(options.user.id as ArrayBuffer)).toBe("test");
    expect(options.excludeCredentials).toHaveLength(1);
  });

  test("encodes an attestation credential without leaking binary fields as arrays", () => {
    const rawId = new Uint8Array([9, 8, 7]).buffer;
    const encoded = encodeAttestation({
      id: "cred-1",
      rawId,
      type: "public-key",
      authenticatorAttachment: "platform",
      response: {
        clientDataJSON: new Uint8Array([1]).buffer,
        attestationObject: new Uint8Array([2, 3]).buffer,
      },
      getClientExtensionResults: () => ({ credProps: { rk: true } }),
    } as unknown as PublicKeyCredential);
    expect(encoded.id).toBe("cred-1");
    expect(typeof encoded.rawId).toBe("string");
    expect((encoded.response as { attestationObject: string }).attestationObject).toBe(bufToB64url(new Uint8Array([2, 3]).buffer));
  });
});
