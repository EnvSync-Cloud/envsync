/** The request a browser proof was signed for. The signature is checked by the API, not here. */
export function proofTarget(proof: string): { method: string; htu: string } | null {
  const part = proof.split(".")[1];
  if (!part) return null;
  try {
    const padded = part.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const claims = JSON.parse(atob(padded)) as { htm?: unknown; htu?: unknown };
    if (typeof claims.htm !== "string" || typeof claims.htu !== "string") return null;
    return normalize(claims.htm, claims.htu);
  } catch {
    return null;
  }
}

function normalize(method: string, htu: string): { method: string; htu: string } | null {
  try {
    const url = new URL(htu);
    url.search = "";
    url.hash = "";
    return { method: method.toUpperCase(), htu: url.toString() };
  } catch {
    return null;
  }
}

function matchingProofIndex(
  proofs: readonly string[],
  used: Set<number>,
  method: string,
  htu: string,
): number {
  const wanted = normalize(method, htu);
  if (!wanted) return -1;
  for (let index = 0; index < proofs.length; index++) {
    if (used.has(index)) continue;
    const target = proofTarget(proofs[index] ?? "");
    if (!target || target.method !== wanted.method || target.htu !== wanted.htu) continue;
    return index;
  }
  return -1;
}

/** True when a later take would find a proof. Does not mark that proof used. */
export function hasMatchingProof(
  proofs: readonly string[],
  used: Set<number>,
  method: string,
  htu: string,
): boolean {
  return matchingProofIndex(proofs, used, method, htu) >= 0;
}

/**
 * Picks the unused proof signed for this exact request.
 * Parallel calls finish in arrival order, so a single queue index would
 * attach a proof for one URL to a different call.
 */
export function takeMatchingProof(
  proofs: readonly string[],
  used: Set<number>,
  method: string,
  htu: string,
): string | null {
  const index = matchingProofIndex(proofs, used, method, htu);
  if (index < 0) return null;
  used.add(index);
  return proofs[index] ?? "";
}
