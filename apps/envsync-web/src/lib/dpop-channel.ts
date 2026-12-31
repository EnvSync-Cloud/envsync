import { loadOrCreateDeviceKey } from "@/lib/dpop-key";
import { rememberTokenHash, signDpopProof } from "@/lib/dpop-proof";

type Challenge = { method: string; htu: string; ath?: string };

function readChallenge(body: string): Challenge | null {
  if (!body.includes("DPOP_CHALLENGE")) return null;
  const escaped = body.match(/\{\\"method\\":.*?\}/);
  const plain = body.match(/\{"method":.*?\}/);
  const raw = escaped?.[0]?.replaceAll('\\"', '"') ?? plain?.[0];
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Challenge;
    if (parsed.method && parsed.htu) return parsed;
  } catch {
    return null;
  }
  return null;
}

/** Retries one same-origin server function until each DPoP proof it asked for is attached. */
export function dpopFetch(attempt = crypto.randomUUID()): typeof fetch {
  const proofs: string[] = [];
  const send: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("x-envsync-dpop-attempt", attempt);
    headers.set("x-envsync-dpop-proofs", JSON.stringify(proofs));
    const response = await fetch(input, { ...init, headers });
    if (proofs.length >= 12) return response;
    const challenge = readChallenge(await response.clone().text());
    if (!challenge) return response;
    if (challenge.ath) rememberTokenHash(challenge.ath);
    const key = await loadOrCreateDeviceKey();
    proofs.push(
      await signDpopProof({
        privateKey: key.privateKey,
        publicJwk: key.publicJwk,
        method: challenge.method,
        url: challenge.htu,
        accessTokenHash: challenge.ath,
      }),
    );
    return send(input, init);
  };
  return send;
}
