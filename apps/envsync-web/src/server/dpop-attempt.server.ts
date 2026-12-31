import "@tanstack/react-start/server-only";
import { createHash } from "node:crypto";
import { getRequestHeader } from "@tanstack/react-start/server";

import { AppError } from "@/lib/app-error";

type Cached = { status: number; body: string; contentType: string | null; setCookie: string[] };
type Slot = { next: number; done: Map<string, Cached> };

const slots = new Map<string, Slot>();

function slotFor(id: string) {
  let slot = slots.get(id);
  if (!slot) {
    slot = { next: 0, done: new Map() };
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

function challenge(input: { method: string; url: string; accessToken?: string }) {
  const target = new URL(input.url);
  target.search = "";
  target.hash = "";
  const ath = input.accessToken
    ? createHash("sha256").update(input.accessToken).digest("base64url")
    : undefined;
  throw new AppError(
    JSON.stringify({ method: input.method.toUpperCase(), htu: target.toString(), ath }),
    401,
    "DPOP_CHALLENGE",
  );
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
  if (current.proofs.length <= current.slot.next) {
    challenge({ method: input.method, url: input.url, accessToken: input.accessToken });
  }
  const proof = current.proofs[current.slot.next]!;
  current.slot.next += 1;
  current.slot.done.set(key, { status: 0, body: proof, contentType: null, setCookie: [] });
  return proof;
}

export async function fetchWithBrowserProof(
  url: string,
  init: RequestInit & { accessToken?: string; htu: string },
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
  if (current.proofs.length <= current.slot.next) {
    challenge({ method, url: init.htu, accessToken: init.accessToken });
  }
  const proof = current.proofs[current.slot.next]!;
  current.slot.next += 1;
  const { accessToken: _accessToken, htu: _htu, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("DPoP", proof);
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
