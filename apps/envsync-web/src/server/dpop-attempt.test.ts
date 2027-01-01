import { afterEach, expect, mock, test } from "bun:test";

import { AppError } from "@/lib/app-error";

mock.module("@tanstack/react-start/server-only", () => ({}));

const { fetchWithBrowserProof, nextBrowserProof, noteRotatedThumbprint, useDpopHeaderReader, useDpopRequestReader } =
  await import("./dpop-attempt.server");

const originalFetch = globalThis.fetch;
afterEach(() => {
  useDpopHeaderReader(null);
  useDpopRequestReader(null);
  globalThis.fetch = originalFetch;
});

const HTU = "https://api.example.test/api/change_request";

function jwt(claims: object): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${part({ alg: "ES256", typ: "dpop+jwt" })}.${part(claims)}.sig`;
}

function proof(): string {
  return jwt({ htm: "GET", htu: HTU });
}

function useAttempt(id: string, proofs: string[]) {
  useDpopHeaderReader((name) => {
    if (name === "x-envsync-dpop-attempt") return id;
    if (name === "x-envsync-dpop-proofs") return JSON.stringify(proofs);
    return undefined;
  });
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

test("different change-request statuses do not replay one response", async () => {
  useAttempt("statuses", [proof(), proof()]);
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    return jsonResponse({ url });
  }) as unknown as typeof fetch;
  try {
    const pending = await fetchWithBrowserProof(
      "https://internal.test/api/change_request?status=pending",
      { method: "GET", htu: HTU },
    );
    const approved = await fetchWithBrowserProof(
      "https://internal.test/api/change_request?status=approved",
      { method: "GET", htu: HTU },
    );
    expect(await pending.json()).toEqual({
      url: "https://internal.test/api/change_request?status=pending",
    });
    expect(await approved.json()).toEqual({
      url: "https://internal.test/api/change_request?status=approved",
    });
    expect(seen).toEqual([
      "https://internal.test/api/change_request?status=pending",
      "https://internal.test/api/change_request?status=approved",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a sibling challenge does not drop the read that already has a proof", async () => {
  useAttempt("parallel", [proof()]);
  let release: (response: Response) => void = () => {};
  let failFetch: (error: Error) => void = () => {};
  let fetches = 0;
  globalThis.fetch = (() => {
    fetches += 1;
    return new Promise<Response>((resolve, reject) => {
      release = resolve;
      failFetch = reject;
    });
  }) as unknown as typeof fetch;

  const pendingUrl = "https://internal.test/api/change_request?status=pending";
  const approvedUrl = "https://internal.test/api/change_request?status=approved";
  const init = { method: "GET", htu: HTU };
  try {
    const pending = fetchWithBrowserProof(pendingUrl, init);
    const approved = fetchWithBrowserProof(approvedUrl, init);
    // `loadShell` → `requestBriefs` fires these together. Workers cancels the
    // proved fetch when the sibling challenge ends the request first.
    const approvedState = { current: "open" as "open" | "rejected" };
    void approved.then(
      () => {},
      () => {
        approvedState.current = "rejected";
      },
    );
    await Promise.resolve();
    if (approvedState.current === "rejected") failFetch(new TypeError("Network connection lost."));
    else release(jsonResponse({ status: "pending" }));

    const [pendingResult, approvedResult] = await Promise.allSettled([pending, approved]);
    expect(approvedResult.status).toBe("rejected");
    if (approvedResult.status === "rejected") {
      expect(approvedResult.reason).toBeInstanceOf(AppError);
      expect((approvedResult.reason as AppError).code).toBe("DPOP_CHALLENGE");
    }
    expect(pendingResult.status).toBe("fulfilled");

    const again = await fetchWithBrowserProof(pendingUrl, init);
    expect(fetches).toBe(1);
    expect(await again.json()).toEqual({ status: "pending" });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a gate left by a finished request is not awaited", async () => {
  const requestA = new Request("https://app.test/a");
  const requestB = new Request("https://app.test/b");
  let current = requestA;
  useDpopRequestReader(() => current);
  useAttempt("foreign-gate", [proof()]);
  let release: (response: Response) => void = () => {};
  globalThis.fetch = (() =>
    new Promise<Response>((resolve) => {
      release = resolve;
    })) as unknown as typeof fetch;
  const pendingUrl = "https://internal.test/api/change_request?status=pending";
  const approvedUrl = "https://internal.test/api/change_request?status=approved";
  const init = { method: "GET", htu: HTU };
  const hung = fetchWithBrowserProof(pendingUrl, init);
  current = requestB;
  const next = fetchWithBrowserProof(approvedUrl, init);
  const outcome = await Promise.race([
    next.then(
      () => "fulfilled",
      (error: unknown) => error,
    ),
    new Promise((resolve) => setTimeout(() => resolve("hung"), 200)),
  ]);
  release(jsonResponse({ status: "pending" }));
  expect(await (await hung).json()).toEqual({ status: "pending" });
  expect(outcome).toBeInstanceOf(AppError);
  expect((outcome as AppError).code).toBe("DPOP_CHALLENGE");
});

type ChallengeFields = { method: string; htu: string; ath?: string; rotate?: boolean; commitJkt?: string };

function challengesOf(error: unknown): ChallengeFields[] {
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe("DPOP_CHALLENGE");
  const payload = JSON.parse((error as AppError).message) as {
    method?: string;
    htu?: string;
    challenges?: ChallengeFields[];
  };
  if (Array.isArray(payload.challenges) && payload.challenges.length > 0) return payload.challenges;
  return [{ method: payload.method ?? "", htu: payload.htu ?? "" }];
}

test("four parallel misses return every challenge in one round", async () => {
  const statuses = ["pending", "failed", "approved", "rejected"];
  const proofs: string[] = [];
  let fetches = 0;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    fetches += 1;
    const url = String(input);
    return Promise.resolve(jsonResponse({ url }));
  }) as unknown as typeof fetch;
  try {
    const found = new Set<string>();
    useAttempt("briefs-batch", proofs);
    const rounds: number[] = [];
    for (let round = 0; round < 3 && found.size < statuses.length; round++) {
      const calls = statuses.map((status) =>
        fetchWithBrowserProof(`https://internal.test/api/change_request?status=${status}`, {
          method: "GET",
          htu: HTU,
          accessToken: "access-token",
        }),
      );
      const settled = await Promise.allSettled(calls);
      const rejected = settled.filter((result) => result.status === "rejected");
      if (rejected.length === 0) {
        for (const result of settled) {
          if (result.status === "fulfilled") found.add((await result.value.json()).url as string);
        }
        rounds.push(0);
        continue;
      }
      const first = challengesOf(rejected[0]?.reason);
      for (const result of rejected) {
        expect(challengesOf(result.reason)).toEqual(first);
      }
      expect(first).toHaveLength(statuses.length - found.size);
      expect(first.every((item) => item.method === "GET" && item.htu === HTU && typeof item.ath === "string")).toBe(
        true,
      );
      rounds.push(first.length);
      for (const item of first) proofs.push(jwt({ htm: item.method, htu: item.htu }));
    }
    expect([...found]).toEqual(
      statuses.map((status) => `https://internal.test/api/change_request?status=${status}`),
    );
    expect(rounds).toEqual([statuses.length, 0]);
    expect(fetches).toBe(statuses.length);
    expect(proofs).toHaveLength(statuses.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a proved call started last is still stored before the challenge", async () => {
  const urls = ["whoami", "permissions", "apps", "flags"].map((name) => `https://api.example.test/api/${name}`);
  const proved = urls[urls.length - 1]!;
  useAttempt("proved-last", [jwt({ htm: "GET", htu: proved })]);
  let fetches = 0;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    fetches += 1;
    return Promise.resolve(jsonResponse({ url: String(input) }));
  }) as unknown as typeof fetch;
  try {
    const settled = await Promise.allSettled(
      urls.map((url) => fetchWithBrowserProof(url, { method: "GET", htu: url })),
    );
    const fulfilled = settled.filter((result) => result.status === "fulfilled");
    expect(fulfilled).toHaveLength(1);
    expect(fetches).toBe(1);
    const missing = challengesOf(settled.find((result) => result.status === "rejected")?.reason);
    expect(missing.map((item) => item.htu).sort()).toEqual(urls.slice(0, -1).sort());
    const again = await fetchWithBrowserProof(proved, { method: "GET", htu: proved });
    expect(fetches).toBe(1);
    expect(await again.json()).toEqual({ url: proved });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("calls that share one prior await still challenge in one wave", async () => {
  const urls = [
    "https://api.example.test/api/whoami",
    "https://api.example.test/api/permissions",
    "https://api.example.test/api/apps",
    "https://api.example.test/api/environments",
  ];
  const proofs: string[] = [];
  useAttempt("after-session", proofs);
  const shared = Promise.resolve();
  const read = async (url: string) => {
    await shared;
    return fetchWithBrowserProof(url, { method: "GET", htu: url });
  };
  const settled = await Promise.allSettled(urls.map((url) => read(url)));
  const items = challengesOf(settled[0]?.status === "rejected" ? settled[0].reason : null);
  expect(items.map((item) => item.htu).sort()).toEqual([...urls].sort());
  expect(settled.every((result) => result.status === "rejected")).toBe(true);
});

test("a loadShell-shaped pair of waves challenges five calls, then four", async () => {
  const wave1 = [
    "https://api.example.test/api/whoami",
    "https://api.example.test/api/permissions",
    "https://api.example.test/api/apps",
    "https://api.example.test/api/environments",
    "https://api.example.test/api/flags",
  ];
  const wave2 = ["pending", "failed", "approved", "rejected"].map(
    (status) => `https://api.example.test/api/change_request/${status}`,
  );
  const proofs: string[] = [];
  let fetches = 0;
  globalThis.fetch = (() => {
    fetches += 1;
    return Promise.resolve(jsonResponse({ ok: true }));
  }) as unknown as typeof fetch;
  const read = (url: string) => fetchWithBrowserProof(url, { method: "GET", htu: url });
  const loadShellLike = async () => {
    await Promise.all(wave1.map((url) => read(url)));
    await Promise.all(wave2.map((url) => read(url)));
  };
  try {
    useAttempt("shell-waves", proofs);
    const sizes: number[] = [];
    let rounds = 0;
    for (; rounds < 5; rounds++) {
      try {
        await loadShellLike();
        break;
      } catch (error) {
        const items = challengesOf(error);
        sizes.push(items.length);
        for (const item of items) proofs.push(jwt({ htm: item.method, htu: item.htu }));
      }
    }
    expect(sizes).toEqual([wave1.length, wave2.length]);
    expect(rounds).toBe(2);
    expect(fetches).toBe(wave1.length + wave2.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("nextBrowserProof joins the same challenge wave as a parallel fetch", async () => {
  const tokenUrl = "https://auth.example.test/oauth/token";
  const apiUrl = "https://api.example.test/api/machine_vault/step-up/exchange";
  const proofs: string[] = [];
  useAttempt("step-up-wave", proofs);
  globalThis.fetch = (() => Promise.resolve(jsonResponse({ ok: true }))) as unknown as typeof fetch;
  try {
    const settled = await Promise.allSettled([
      nextBrowserProof({ method: "POST", url: tokenUrl }),
      fetchWithBrowserProof("https://internal.test/api/machine_vault/step-up/exchange", {
        method: "POST",
        htu: apiUrl,
      }),
    ]);
    expect(settled.every((result) => result.status === "rejected")).toBe(true);
    const items = challengesOf(settled[0]?.status === "rejected" ? settled[0].reason : null);
    expect(items.map((item) => item.htu).sort()).toEqual([apiUrl, tokenUrl].sort());
    expect(challengesOf(settled[1]?.status === "rejected" ? settled[1].reason : null)).toEqual(items);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a confirmed rotation is attached once to the batched challenge", async () => {
  const first = "https://api.example.test/api/whoami";
  const second = "https://api.example.test/api/flags";
  useAttempt("commit-batch", []);
  noteRotatedThumbprint("thumb-print");
  const settled = await Promise.allSettled([
    fetchWithBrowserProof(first, { method: "GET", htu: first }),
    fetchWithBrowserProof(second, { method: "GET", htu: second, rotateDpop: true }),
  ]);
  const items = challengesOf(settled[0]?.status === "rejected" ? settled[0].reason : null);
  expect(items).toHaveLength(2);
  expect(items.filter((item) => item.commitJkt === "thumb-print")).toHaveLength(1);
  expect(items.find((item) => item.htu === second)?.rotate).toBe(true);
  const again = await Promise.allSettled([
    fetchWithBrowserProof(first, { method: "GET", htu: first }),
    fetchWithBrowserProof(second, { method: "GET", htu: second }),
  ]);
  const follow = challengesOf(again[0]?.status === "rejected" ? again[0].reason : null);
  expect(follow.every((item) => item.commitJkt === undefined)).toBe(true);
});
