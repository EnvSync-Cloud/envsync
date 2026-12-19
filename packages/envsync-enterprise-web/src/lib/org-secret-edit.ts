export type OrgSecretPayloadKeyInput = {
  name: string;
  description?: string | null;
  value?: string;
};

/** A blank or whitespace-only draft keeps the current secret. Other values are stored as typed. */
export function orgSecretEditValue(value: string): string | undefined {
  return value.trim().length > 0 ? value : undefined;
}

/** Fingerprint of a secret edit. The value itself is not stored in the key. */
export function orgSecretPayloadKey(payload: OrgSecretPayloadKeyInput): string {
  const value = payload.value ?? "";
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash) ^ value.charCodeAt(index);
  }
  return `${payload.name}\n${payload.description ?? ""}\n${value.length}:${hash >>> 0}`;
}

/** Create preview also covers provider refs, rotation policy, and advanced metadata. */
export function orgSecretCreatePreviewKey(
  input: OrgSecretPayloadKeyInput & {
    providerRefs: string;
    rotationPolicy: string;
    metadataRaw: string;
  },
): string {
  return [
    orgSecretPayloadKey(input),
    input.providerRefs,
    input.rotationPolicy,
    input.metadataRaw,
  ].join("\n");
}
