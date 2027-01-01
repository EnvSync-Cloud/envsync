import { afterEach, expect, mock, test } from "bun:test";

import { AppError, isDpopChallenge, rethrowDpopChallenge } from "@/lib/app-error";

mock.module("@tanstack/react-start/server-only", () => ({}));

const { fetchWithBrowserProof, useDpopHeaderReader } = await import("./dpop-attempt.server");
const { remembered } = await import("./remembered.server");

const originalFetch = globalThis.fetch;
afterEach(() => {
  useDpopHeaderReader(null);
  globalThis.fetch = originalFetch;
});

const HTU = "https://api.example.test/api/change_request";
const ORG = "org-1";
const SESSION = "shell-session/decided";

type Brief = { id: string; status: string; at: string };

function jwt(claims: object): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${part({ alg: "ES256", typ: "dpop+jwt" })}.${part(claims)}.sig`;
}

function useAttempt(id: string, proofs: string[]) {
  useDpopHeaderReader((name) => {
    if (name === "x-envsync-dpop-attempt") return id;
    if (name === "x-envsync-dpop-proofs") return JSON.stringify(proofs);
    return undefined;
  });
}

function noRequests(error: unknown): Brief[] {
  rethrowDpopChallenge(error);
  return [];
}

/** The same four reads `requestBriefs` starts together. Decided lists go through `remembered`. */
async function requestBriefs(fetchList: (status: string) => Promise<Brief[]>) {
  const decided = (status: string) =>
    remembered(SESSION, `${status}/${ORG}`, () => fetchList(status).catch(noRequests));
  const lists = await Promise.all([
    fetchList("pending").catch(noRequests),
    fetchList("failed").catch(noRequests),
    decided("approved"),
    decided("rejected"),
  ]);
  return lists.flat();
}

test("requestBriefs finishes every DPoP round without a plain error", async () => {
  const statuses = ["pending", "failed", "approved", "rejected"];
  const proofs: string[] = [];
  const seen: string[] = [];
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const status = new URL(url).searchParams.get("status") ?? "";
    return Promise.resolve(
      new Response(JSON.stringify([{ id: status, status, at: "2026-01-01T00:00:00Z" }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as unknown as typeof fetch;

  const fetchList = async (status: string): Promise<Brief[]> => {
    const response = await fetchWithBrowserProof(
      `https://internal.test/api/change_request?status=${status}`,
      { method: "GET", htu: HTU },
    );
    if (!response.ok) throw new AppError("no", response.status);
    return (await response.json()) as Brief[];
  };

  let briefs: Brief[] = [];
  let settled = false;
  let challengeRounds = 0;
  useAttempt("shell-briefs", proofs);
  for (let round = 0; round < 3 && !settled; round++) {
    try {
      briefs = await requestBriefs(fetchList);
      settled = true;
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect(isDpopChallenge(error)).toBe(true);
      challengeRounds += 1;
      const payload = JSON.parse((error as AppError).message) as {
        method?: string;
        htu?: string;
        challenges?: { method: string; htu: string }[];
      };
      const items = payload.challenges?.length
        ? payload.challenges
        : [{ method: payload.method ?? "GET", htu: payload.htu ?? "" }];
      expect(items).toHaveLength(statuses.length);
      for (const item of items) proofs.push(jwt({ htm: item.method, htu: item.htu }));
    }
  }

  expect(settled).toBe(true);
  expect(challengeRounds).toBe(1);
  expect(briefs.map((brief) => brief.status).sort()).toEqual([...statuses].sort());
  expect(proofs).toHaveLength(statuses.length);
  expect(seen).toEqual(
    statuses.map((status) => `https://internal.test/api/change_request?status=${status}`),
  );

  const before = seen.length;
  useAttempt("shell-briefs-again", proofs);
  const again = await requestBriefs(fetchList);
  expect(again.map((brief) => brief.status).sort()).toEqual([...statuses].sort());
  // Open lists are read again. Decided lists are the cached values, not another fetch.
  expect(seen.slice(before)).toEqual([
    "https://internal.test/api/change_request?status=pending",
    "https://internal.test/api/change_request?status=failed",
  ]);
});
