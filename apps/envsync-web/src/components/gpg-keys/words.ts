import type { GpgAlgorithm, GpgKey } from "@/data/gpg-keys.functions";

export const TRUST = [
  { value: "ultimate", label: "Ours", hint: "Made or owned by this organization" },
  { value: "full", label: "Full", hint: "Checked, and trusted to vouch for others" },
  { value: "marginal", label: "Some", hint: "Needs a second key to agree" },
  { value: "unknown", label: "Not checked", hint: "Just imported" },
  { value: "never", label: "Never", hint: "Don't trust anything it vouches for" },
];

export const ALGORITHMS: { value: GpgAlgorithm; label: string }[] = [
  { value: "ecc-curve25519", label: "ECC Curve25519" },
  { value: "ecc-p256", label: "ECC P-256" },
  { value: "ecc-p384", label: "ECC P-384" },
  { value: "rsa", label: "RSA 4096" },
];

export function algorithmName({ algorithm, size }: GpgKey) {
  if (algorithm === "rsa") return `RSA ${size ?? ""}`.trim();
  // An imported key can use the older name of the same curve.
  if (/25519/.test(algorithm)) return "ECC Curve25519";
  return ALGORITHMS.find((one) => one.value === algorithm)?.label ?? algorithm;
}

/** A fingerprint in groups of four, which is how people compare them. */
export const inFours = (fingerprint: string) => fingerprint.replace(/(.{4})(?=.)/g, "$1 ");
