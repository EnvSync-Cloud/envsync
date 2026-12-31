import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { getRequestHeader } from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";
import { takeMatchingProof } from "@/lib/dpop-match";

type Cached = { status: number; body: string; contentType: string | null; setCookie: string[] };
type Slot = { used: Set<number>; done: Map<string, Cached>; commitJkt: string };

const slots = new Map<string, Slot>();

function slotFor(id: string) {
  let slot = slots.get(id);
  if (!slot) {
    slot = { used: new Set(), done: new Map(), commitJkt: "" };
    slots.set(id, slot);
    setTimeout(() => slots.delete(id), 60_000).unref?.();
  }
  return slot;
}

function attempt() {
  const id = getRequestHeader("x-envsync-dpop-attempt");
  if (!id) return null;
  let proofs: string[] = [];
  try {
    const parsed = JSON.parse(getRequestHeader("x-envsync-dpop-proofs") ?? "[]") as unknown;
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
  const cacheKey = createHash("sha256").update(`${method}\n${init.htu}\n${body}`).digest("hex");
  const current = attempt();
  if (!current) throw new AppError("DPoP proof is required", 401, "DPOP_REQUIRED");
  const cached = current.slot.done.get(cacheKey);
  if (cached) {
    const headers = new Headers();
    if (cached.contentType) headers.set("content-type", cached.contentType);
    for (const line of cached.setCookie) headers.append("set-cookie", line);
    return new Response(cached.body, { status: cached.status, headers });
  }
  const bind = getRequestHeader("x-envsync-dpop-bind") ?? "";
  if (init.rotateDpop && !bind) {
    challenge({ method, url: init.htu, accessToken: init.accessToken, rotate: true });
  }
  const proof = takeMatchingProof(current.proofs, current.slot.used, method, init.htu);
  if (!proof) {
    challenge({ method, url: init.htu, accessToken: init.accessToken, rotate: Boolean(init.rotateDpop) });
  }
  const { accessToken: _accessToken, htu: _htu, rotateDpop: _rotateDpop, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("DPoP", proof);
  if (init.rotateDpop && bind) headers.set("DPoP-Bind", bind);
  const response = await fetch(url, { ...rest, method, headers });
  const text = await response.text();
  current.slot.done.set(cacheKey, {
    status: response.status,
    body: text,
    contentType: response.headers.get("content-type"),
    setCookie: response.headers.getSetCookie(),
  });
  const replay = new Headers();
  if (response.headers.get("content-type")) {
    replay.set("content-type", response.headers.get("content-type")!);
  }
  for (const line of response.headers.getSetCookie()) replay.append("set-cookie", line);
  return new Response(text, { status: response.status, headers: replay });
}
