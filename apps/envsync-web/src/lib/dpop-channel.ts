import { commitDeviceKey, generateDeviceKey, loadOrCreateDeviceKey, type DeviceKeyRecord } from "@/lib/dpop-key";
import { publicJwkThumbprint, rememberTokenHash, signDpopProof } from "@/lib/dpop-proof";

type Challenge = { method: string; htu: string; ath?: string; rotate?: boolean; commitJkt?: string };

type PendingKey = { record: DeviceKeyRecord; jkt: string };

/**
 * The challenge is an AppError message. Start serializes that error with Seroval,
 * which JSON-encodes the message, so the quotes are escaped more than once.
 * A single unescape misses the real body and the call stops before the token exchange.
 * A batch is `{ challenges: [...] }`. One proof is still the flat `{ method, htu }` object.
 */
function peel(raw: string): unknown {
  let current = raw;
  for (let pass = 0; pass < 4; pass++) {
    try {
      return JSON.parse(current) as unknown;
    } catch {
      // Keep peeling Seroval's JSON string encoding.
    }
    if (!current.includes("\\")) return null;
    current = current.replaceAll('\\"', '"').replaceAll("\\\\", "\\");
  }
  return null;
}

function extractObject(body: string, marker: string): string | null {
  const at = body.indexOf(marker);
  if (at < 0) return null;
  const start = body.lastIndexOf("{", at);
  if (start < 0) return null;
  let depth = 0;
  for (let index = start; index < body.length; index++) {
    const char = body[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return body.slice(start, index + 1);
    }
  }
  return null;
}

function isChallenge(value: unknown): value is Challenge {
  if (!value || typeof value !== "object") return false;
  const item = value as Challenge;
  return typeof item.method === "string" && typeof item.htu === "string";
}

function readChallenges(body: string): Challenge[] | null {
  if (!body.includes("DPOP_CHALLENGE")) return null;
  const batched = peel(extractObject(body, "challenges") ?? "");
  const list = batched && typeof batched === "object" ? (batched as { challenges?: unknown }).challenges : null;
  if (Array.isArray(list)) {
    const challenges = list.filter(isChallenge);
    if (challenges.length > 0) return challenges;
  }
  const single = peel(extractObject(body, "method") ?? "");
  if (isChallenge(single)) return [single];
  return null;
}

function createAttemptId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Retries one same-origin server function until each DPoP proof it asked for is attached. */
export function dpopFetch(attempt?: string): typeof fetch {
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
    // One server function can ask for several waves of proofs. A staff page
    // reads every person, role, team and key, so twelve rounds is not enough.
    if (++spins >= 48) return response;
    const challenges = readChallenges(await response.clone().text());
    if (!challenges) {
      await acceptRotation(response.headers.get("x-envsync-dpop-jkt") ?? "");
      return response;
    }
    for (const challenge of challenges) {
      if (challenge.ath) rememberTokenHash(challenge.ath);
    }
    const commitJkt = challenges.find((challenge) => challenge.commitJkt)?.commitJkt ?? "";
    await acceptRotation(commitJkt);
    const key = await loadOrCreateDeviceKey();
    const rotate = challenges.find((challenge) => challenge.rotate);
    const rest = rotate ? challenges.filter((challenge) => challenge !== rotate) : challenges;
    if (rotate && !pending) {
      const record = await generateDeviceKey();
      const jkt = await publicJwkThumbprint(record.publicJwk);
      const prevJkt = await publicJwkThumbprint(key.publicJwk);
      pending = { record, jkt };
      proofs.push(
        await signDpopProof({
          privateKey: key.privateKey,
          publicJwk: key.publicJwk,
          method: rotate.method,
          url: rotate.htu,
          accessTokenHash: rotate.ath,
          dpopJkt: jkt,
        }),
      );
      bindProof = await signDpopProof({
        privateKey: record.privateKey,
        publicJwk: record.publicJwk,
        method: rotate.method,
        url: rotate.htu,
        prevJkt,
      });
    }
    const signed = await Promise.all(
      rest.map((challenge) =>
        signDpopProof({
          privateKey: key.privateKey,
          publicJwk: key.publicJwk,
          method: challenge.method,
          url: challenge.htu,
          accessTokenHash: challenge.ath,
        }),
      ),
    );
    proofs.push(...signed);
    return send(input, init);
  };
  return send as typeof fetch;
}
