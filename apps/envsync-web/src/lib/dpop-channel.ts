import { commitDeviceKey, generateDeviceKey, loadOrCreateDeviceKey, type DeviceKeyRecord } from "@/lib/dpop-key";
import { publicJwkThumbprint, rememberTokenHash, signDpopProof } from "@/lib/dpop-proof";
import { moveToSecureLoopback } from "@/lib/secure-loopback";

type Challenge = { method: string; htu: string; ath?: string; rotate?: boolean; commitJkt?: string };

type PendingKey = { record: DeviceKeyRecord; jkt: string };

/**
 * The challenge is an AppError message. Start serializes that error with Seroval,
 * which JSON-encodes the message, so the quotes are escaped more than once.
 * A single unescape misses the real body and the call stops before the token exchange.
 */
function readChallenge(body: string): Challenge | null {
  if (!body.includes("DPOP_CHALLENGE")) return null;
  const marker = body.indexOf("method");
  if (marker < 0) return null;
  const start = body.lastIndexOf("{", marker);
  const end = body.indexOf("}", marker);
  if (start < 0 || end < 0) return null;
  let raw = body.slice(start, end + 1);
  for (let pass = 0; pass < 4; pass++) {
    try {
      const parsed = JSON.parse(raw) as Challenge;
      if (typeof parsed.method === "string" && typeof parsed.htu === "string") return parsed;
    } catch {
      // Keep peeling Seroval's JSON string encoding.
    }
    if (!raw.includes("\\")) return null;
    raw = raw.replaceAll('\\"', '"').replaceAll("\\\\", "\\");
  }
  return null;
}

function createAttemptId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Retries one same-origin server function until each DPoP proof it asked for is attached. */
export function dpopFetch(attempt?: string): typeof fetch {
  if (moveToSecureLoopback()) return (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
  const id = attempt ?? createAttemptId();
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
    headers.set("x-envsync-dpop-attempt", id);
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
