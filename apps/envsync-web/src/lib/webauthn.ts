function b64urlToBuf(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function bufToB64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function asB64url(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

export function decodeCreateOptions(
  publicKey: Record<string, unknown>,
): PublicKeyCredentialCreationOptions {
  const challenge = asB64url(publicKey.challenge);
  if (!challenge) {
    throw new Error("Passkey setup is missing a challenge.");
  }
  const user = publicKey.user as Record<string, unknown> | undefined;
  const userId = asB64url(user?.id);
  if (!user || !userId) {
    throw new Error("Passkey setup is missing a user.");
  }
  const exclude = Array.isArray(publicKey.excludeCredentials)
    ? publicKey.excludeCredentials.map((entry) => {
        const cred = entry as Record<string, unknown>;
        const id = asB64url(cred.id);
        if (!id) throw new Error("Passkey setup has an invalid excluded credential.");
        return {
          ...cred,
          id: b64urlToBuf(id),
          type: (cred.type as PublicKeyCredentialType) || "public-key",
        };
      })
    : undefined;
  return {
    ...(publicKey as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64urlToBuf(challenge),
    user: {
      ...(user as unknown as PublicKeyCredentialUserEntity),
      id: b64urlToBuf(userId),
    },
    excludeCredentials: exclude,
  };
}

export function encodeAttestation(cred: PublicKeyCredential): Record<string, unknown> {
  const res = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bufToB64url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment ?? "",
    response: {
      clientDataJSON: bufToB64url(res.clientDataJSON),
      attestationObject: bufToB64url(res.attestationObject),
    },
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
  };
}

export { b64urlToBuf, bufToB64url };
