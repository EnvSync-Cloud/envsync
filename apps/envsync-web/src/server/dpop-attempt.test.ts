import { afterEach, expect, mock, test } from "bun:test";

import { AppError } from "@/lib/app-error";

mock.module("@tanstack/react-start/server-only", () => ({}));

const { fetchWithBrowserProof, useDpopHeaderReader, useDpopRequestReader } = await import(
  "./dpop-attempt.server"
);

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

test("four status lists settle within one proof per list", async () => {
  const statuses = ["pending", "failed", "approved", "rejected"];
  const attempt = "briefs";
  const proofs: string[] = [];
  let fetches = 0;
  globalThis.fetch = ((input: RequestInfo | URL) => {
    fetches += 1;
    const url = String(input);
    return Promise.resolve(jsonResponse({ url }));
  }) as unknown as typeof fetch;
  try {
    const found = new Set<string>();
    useAttempt(attempt, proofs);
    // The browser signs the one challenge Promise.all surfaces, then retries.
    for (let round = 0; round < statuses.length + 1 && found.size < statuses.length; round++) {
      const calls = statuses.map((status) =>
        fetchWithBrowserProof(`https://internal.test/api/change_request?status=${status}`, {
          method: "GET",
          htu: HTU,
        }),
      );
      const settled = await Promise.allSettled(calls);
      let challenged = false;
      for (const result of settled) {
        if (result.status === "fulfilled") {
          found.add((await result.value.json()).url as string);
          continue;
        }
        expect(result.reason).toBeInstanceOf(AppError);
        expect((result.reason as AppError).code).toBe("DPOP_CHALLENGE");
        if (!challenged) {
          challenged = true;
          const payload = JSON.parse((result.reason as AppError).message) as { htu: string };
          proofs.push(jwt({ htm: "GET", htu: payload.htu }));
        }
      }
    }
    expect([...found]).toEqual(
      statuses.map((status) => `https://internal.test/api/change_request?status=${status}`),
    );
    expect(fetches).toBe(statuses.length);
    expect(proofs).toHaveLength(statuses.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
