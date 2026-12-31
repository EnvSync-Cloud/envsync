import { commitDeviceKey, generateDeviceKey, loadOrCreateDeviceKey, type DeviceKeyRecord } from "@/lib/dpop-key";
import { publicJwkThumbprint, rememberTokenHash, signDpopProof } from "@/lib/dpop-proof";

type Challenge = { method: string; htu: string; ath?: string; rotate?: boolean; commitJkt?: string };

type PendingKey = { record: DeviceKeyRecord; jkt: string };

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
  let bindProof = "";
  let pending: PendingKey | null = null;
  let spins = 0;

  const acceptRotation = async (jkt: string) => {
    if (!pending || !jkt || jkt !== pending.jkt) return;
    await commitDeviceKey(pending.record);
    pending = null;
  };

  const send = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    headers.set("x-envsync-dpop-attempt", attempt);
    headers.set("x-envsync-dpop-proofs", JSON.stringify(proofs));
    if (bindProof) headers.set("x-envsync-dpop-bind", bindProof);
    const response = await fetch(input, { ...init, headers });
    if (++spins >= 12) return response;
    const challenge = readChallenge(await response.clone().text());
    if (!challenge) {
      await acceptRotation(response.headers.get("x-envsync-dpop-jkt") ?? "");
      return response;
    }
    if (challenge.ath) rememberTokenHash(challenge.ath);
    await acceptRotation(challenge.commitJkt ?? "");
    if (challenge.rotate) {
      if (!pending) {
        const current = await loadOrCreateDeviceKey();
        const record = await generateDeviceKey();
        const jkt = await publicJwkThumbprint(record.publicJwk);
        const prevJkt = await publicJwkThumbprint(current.publicJwk);
        pending = { record, jkt };
        proofs.push(
          await signDpopProof({
            privateKey: current.privateKey,
            publicJwk: current.publicJwk,
            method: challenge.method,
            url: challenge.htu,
            accessTokenHash: challenge.ath,
            dpopJkt: jkt,
          }),
        );
        bindProof = await signDpopProof({
          privateKey: record.privateKey,
          publicJwk: record.publicJwk,
          method: challenge.method,
          url: challenge.htu,
          prevJkt,
        });
      }
      return send(input, init);
    }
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
  return send as typeof fetch;
}
