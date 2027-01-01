import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { getRequest, getRequestHeader } from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";
import { hasMatchingProof, takeMatchingProof } from "@/lib/dpop-match";

type Cached = { status: number; body: string; contentType: string | null; setCookie: string[] };
type Gate = { request: Request | null; done: Promise<void> };
type Slot = {
  used: Set<number>;
  done: Map<string, Cached>;
  commitJkt: string;
  pending: Gate[];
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
    slot = { used: new Set(), done: new Map(), commitJkt: "", pending: [] };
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

function challenge(input: { method: string; url: string; accessToken?: string; rotate?: boolean }): never {
  const target = new URL(input.url);
  target.search = "";
  target.hash = "";
  const ath = input.accessToken
    ? createHash("sha256").update(input.accessToken).digest("base64url")
    : undefined;
  const current = attempt();
  const commitJkt = current?.slot.commitJkt ?? "";
  if (current) current.slot.commitJkt = "";
  const payload: Record<string, unknown> = {
    method: input.method.toUpperCase(),
    htu: target.toString(),
  };
  if (ath) payload.ath = ath;
  if (input.rotate) payload.rotate = true;
  if (commitJkt) payload.commitJkt = commitJkt;
  throw new AppError(JSON.stringify(payload), 401, "DPOP_CHALLENGE");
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
export function nextBrowserProof(input: { method: string; url: string; accessToken?: string }) {
  const current = attempt();
  if (!current) throw new AppError("DPoP proof is required", 401, "DPOP_REQUIRED");
  const key = `proof:${input.method.toUpperCase()}:${input.url}`;
  const cached = current.slot.done.get(key);
  if (cached) return cached.body;
  const proof = takeMatchingProof(current.proofs, current.slot.used, input.method, input.url);
  if (!proof) challenge({ method: input.method, url: input.url, accessToken: input.accessToken });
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
    if (current.slot.pending.length > 0) await waitForPending(current.slot, request);
    const rotated = current.slot.done.get(cacheKey);
    if (rotated) return replay(rotated);
    challenge({ method, url: init.htu, accessToken: init.accessToken, rotate: true });
  }
  const proof = takeMatchingProof(current.proofs, current.slot.used, method, init.htu);
  if (!proof) {
    // Store the calls that already hold a proof before this challenge ends the
    // server function. Otherwise Workers cancels those fetches, the proof is
    // spent, and the next round asks for the same URL again.
    if (current.slot.pending.length > 0) await waitForPending(current.slot, request);
    const late = current.slot.done.get(cacheKey);
    if (late) return replay(late);
    challenge({
      method,
      url: init.htu,
      accessToken: init.accessToken,
      rotate: Boolean(init.rotateDpop),
    });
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
