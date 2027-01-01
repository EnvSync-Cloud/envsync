import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { getRequest, getRequestHeader } from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";
import { hasMatchingProof, takeMatchingProof } from "@/lib/dpop-match";

type Cached = { status: number; body: string; contentType: string | null; setCookie: string[] };
type Gate = { request: Request | null; done: Promise<void> };
type ChallengeFields = {
  method: string;
  htu: string;
  ath?: string;
  rotate?: boolean;
  commitJkt?: string;
};
type Wave = {
  request: Request | null;
  items: ChallengeFields[];
  /** Set before the wave waits, so a later request cannot join this promise. */
  sealed: boolean;
  ready: Promise<ChallengeFields[]>;
  finish: (items: ChallengeFields[]) => void;
};
type Slot = {
  used: Set<number>;
  done: Map<string, Cached>;
  commitJkt: string;
  pending: Gate[];
  waves: Wave[];
};

const slots = new Map<string, Slot>();

type HeaderRead = (name: string) => string | null | undefined;
let readHeader: HeaderRead = (name) => getRequestHeader(name as "user-agent");

/** Tests pass the attempt headers without a Start request. */
export function useDpopHeaderReader(read: HeaderRead | null) {
  readHeader = read ?? ((name) => getRequestHeader(name as "user-agent"));
}

let readRequest: (() => Request | null) | null = null;

/** Tests name which request a proof fetch belongs to. */
export function useDpopRequestReader(read: (() => Request | null) | null) {
  readRequest = read;
}

function requestOf(): Request | null {
  if (readRequest) return readRequest();
  try {
    return getRequest();
  } catch {
    return null;
  }
}

function slotFor(id: string) {
  let slot = slots.get(id);
  if (!slot) {
    slot = { used: new Set(), done: new Map(), commitJkt: "", pending: [], waves: [] };
    slots.set(id, slot);
    setTimeout(() => slots.delete(id), 60_000).unref?.();
  }
  return slot;
}

function replay(cached: Cached): Response {
  const headers = new Headers();
  if (cached.contentType) headers.set("content-type", cached.contentType);
  for (const line of cached.setCookie) headers.append("set-cookie", line);
  return new Response(cached.body, { status: cached.status, headers });
}

/**
 * Copies the gates still in flight for this request. Removing them here would let a later
 * sibling throw before the proved fetch is stored, and Workers would cancel it.
 * A gate from a request that already ended must not be awaited: that promise can never settle.
 */
async function waitForPending(slot: Slot, request: Request | null) {
  slot.pending = slot.pending.filter((gate) => gate.request === request);
  while (slot.pending.length > 0) {
    const batch = [...slot.pending];
    await Promise.allSettled(batch.map((gate) => gate.done));
    for (const gate of batch) {
      const index = slot.pending.indexOf(gate);
      if (index >= 0) slot.pending.splice(index, 1);
    }
  }
}

/**
 * Whether this attempt already carries a proof for the exchange.
 * Peeking must not mark the proof used: the fetch still has to take it.
 * A missing attempt or proof is not prepared, and the fetch answers with a challenge.
 */
export function browserProofPrepared(method: string, url: string): boolean {
  const current = attempt();
  if (!current) return false;
  return hasMatchingProof(current.proofs, current.slot.used, method, url);
}

function attempt() {
  const id = readHeader("x-envsync-dpop-attempt");
  if (!id) return null;
  let proofs: string[] = [];
  try {
    const parsed = JSON.parse(readHeader("x-envsync-dpop-proofs") ?? "[]") as unknown;
    if (Array.isArray(parsed)) proofs = parsed.filter((item): item is string => typeof item === "string");
  } catch {
    proofs = [];
  }
  return { proofs, slot: slotFor(id) };
}

function challengeItem(input: {
  method: string;
  url: string;
  accessToken?: string;
  rotate?: boolean;
}): ChallengeFields {
  const target = new URL(input.url);
  target.search = "";
  target.hash = "";
  const item: ChallengeFields = { method: input.method.toUpperCase(), htu: target.toString() };
  if (input.accessToken) {
    item.ath = createHash("sha256").update(input.accessToken).digest("base64url");
  }
  if (input.rotate) item.rotate = true;
  return item;
}

/**
 * Closes one concurrent wave. The promise settles in this request, after proved
 * siblings have stored their responses. A later request never awaits it.
 */
async function closeWave(slot: Slot, wave: Wave) {
  if (wave.sealed) return;
  wave.sealed = true;
  const index = slot.waves.indexOf(wave);
  if (index >= 0) slot.waves.splice(index, 1);
  try {
    // A proved call started in the same turn pushes its gate before this microtask.
    // Waiting here stores that response before the challenge ends the server function.
    // An empty list must not await: that yield would let a later call start I/O that
    // this wave then cancels.
    if (slot.pending.some((gate) => gate.request === wave.request)) {
      await waitForPending(slot, wave.request);
    }
    const commitJkt = slot.commitJkt;
    if (commitJkt) {
      slot.commitJkt = "";
      const carrier = wave.items.find((item) => item.rotate) ?? wave.items[0];
      if (carrier) carrier.commitJkt = commitJkt;
    }
  } catch {
    // The callers still receive the challenges they joined with.
  }
  wave.finish(wave.items.slice());
}

function joinWave(slot: Slot, request: Request | null, item: ChallengeFields): Promise<ChallengeFields[]> {
  let wave = slot.waves.find((candidate) => candidate.request === request && !candidate.sealed);
  if (!wave) {
    let finish: (items: ChallengeFields[]) => void = () => {};
    const ready = new Promise<ChallengeFields[]>((resolve) => {
      finish = resolve;
    });
    wave = { request, items: [], sealed: false, ready, finish };
    slot.waves.push(wave);
    const opened = wave;
    // Already-queued sibling continuations run before this, so they join the same wave.
    queueMicrotask(() => {
      void closeWave(slot, opened);
    });
  }
  wave.items.push(item);
  return wave.ready;
}

/**
 * Every call that still needs a proof in this turn shares one payload.
 * Identical `htu` entries stay repeated: the four change-request lists sign the
 * same target and each call consumes one proof.
 */
async function cachedOrChallenge(
  slot: Slot,
  request: Request | null,
  cacheKey: string,
  input: { method: string; url: string; accessToken?: string; rotate?: boolean },
): Promise<Cached> {
  // Yield once so a proved sibling started alongside this call can register its gate.
  await Promise.resolve();
  if (slot.pending.length > 0) await waitForPending(slot, request);
  const ready = slot.done.get(cacheKey);
  if (ready) return ready;
  const items = await joinWave(slot, request, challengeItem(input));
  const late = slot.done.get(cacheKey);
  if (late) return late;
  throw new AppError(JSON.stringify({ challenges: items }), 401, "DPOP_CHALLENGE");
}

/** The thumbprint Atrium bound. The browser commits its new key only when this matches. */
export function noteRotatedThumbprint(jkt: string) {
  const current = attempt();
  if (!current || !jkt) return;
  current.slot.commitJkt = jkt;
}

/**
 * Browser proofs arrive on the server-function request. This never signs.
 * A missing proof becomes a challenge the browser answers, then the call retries.
 * Completed responses are replayed so a retry does not rotate a token twice.
 */
/** A proof the browser signed for a URL this process will not fetch itself. */
export async function nextBrowserProof(input: { method: string; url: string; accessToken?: string }) {
  const current = attempt();
  if (!current) throw new AppError("DPoP proof is required", 401, "DPOP_REQUIRED");
  const method = input.method.toUpperCase();
  const key = `proof:${method}:${input.url}`;
  const cached = current.slot.done.get(key);
  if (cached) return cached.body;
  const proof = takeMatchingProof(current.proofs, current.slot.used, method, input.url);
  if (!proof) {
    const answered = await cachedOrChallenge(current.slot, requestOf(), key, input);
    return answered.body;
  }
  current.slot.done.set(key, { status: 0, body: proof, contentType: null, setCookie: [] });
  return proof;
}

export async function fetchWithBrowserProof(
  url: string,
  init: RequestInit & { accessToken?: string; htu: string; rotateDpop?: boolean },
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const body = typeof init.body === "string" ? init.body : "";
  // `htu` drops the query string. The four change-request lists would otherwise
  // replay whichever status finished first.
  const cacheKey = createHash("sha256").update(`${method}\n${url}\n${body}`).digest("hex");
  const current = attempt();
  if (!current) throw new AppError("DPoP proof is required", 401, "DPOP_REQUIRED");
  const cached = current.slot.done.get(cacheKey);
  if (cached) return replay(cached);
  const request = requestOf();
  const bind = readHeader("x-envsync-dpop-bind") ?? "";
  if (init.rotateDpop && !bind) {
    return replay(
      await cachedOrChallenge(current.slot, request, cacheKey, {
        method,
        url: init.htu,
        accessToken: init.accessToken,
        rotate: true,
      }),
    );
  }
  const proof = takeMatchingProof(current.proofs, current.slot.used, method, init.htu);
  if (!proof) {
    // Store the calls that already hold a proof before this challenge ends the
    // server function. Otherwise Workers cancels those fetches, the proof is
    // spent, and the next round asks for the same URL again.
    return replay(
      await cachedOrChallenge(current.slot, request, cacheKey, {
        method,
        url: init.htu,
        accessToken: init.accessToken,
        rotate: Boolean(init.rotateDpop),
      }),
    );
  }
  const { accessToken: _accessToken, htu: _htu, rotateDpop: _rotateDpop, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("DPoP", proof);
  if (init.rotateDpop && bind) headers.set("DPoP-Bind", bind);
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  const gate = { request, done };
  current.slot.pending.push(gate);
  try {
    const response = await fetch(url, { ...rest, method, headers });
    const text = await response.text();
    current.slot.done.set(cacheKey, {
      status: response.status,
      body: text,
      contentType: response.headers.get("content-type"),
      setCookie: response.headers.getSetCookie(),
    });
    return replay(current.slot.done.get(cacheKey)!);
  } finally {
    release();
    const index = current.slot.pending.indexOf(gate);
    if (index >= 0) current.slot.pending.splice(index, 1);
  }
}
