import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const LOGIN_HTML = join(import.meta.dir, "../../../../docker/atrium/branding/templates/login.html");
const AUTO_TOKEN = "{{if .AutoPasskey}}true{{else}}false{{end}}";
const BEGIN_BODY = { challenge_id: "ch_1", publicKey: { challenge: "Y2hhbGxlbmdl" } };
const WAITING = "Waiting for your passkey…";

type BeginCall = {
  conditional: boolean;
  signal: AbortSignal | null;
  release: (body?: unknown) => void;
};

type GetCall = {
  mediation: string | undefined;
  signal: AbortSignal | undefined;
  challenge: ArrayBuffer | undefined;
};

type HeldGet = {
  reject: (error: unknown) => void;
};

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function indexOfIgnoreCase(text: string, search: string, from = 0) {
  for (let i = text.indexOf("<", from); i !== -1; i = text.indexOf("<", i + 1)) {
    if (text.slice(i, i + search.length).toLowerCase() === search) return i;
  }
  return -1;
}

function passkeyScript(autoPasskey: boolean) {
  const html = readFileSync(LOGIN_HTML, "utf8");
  const openTag = "<script>";
  const open = indexOfIgnoreCase(html, openTag);
  const start = open + openTag.length;
  const end = open === -1 ? -1 : indexOfIgnoreCase(html, "</script>", start);
  const script = open !== -1 && end !== -1 ? html.slice(start, end) : "";
  if (!script.includes(AUTO_TOKEN)) throw new Error("passkey script or AutoPasskey flag missing");
  return script.replaceAll(AUTO_TOKEN, autoPasskey ? "true" : "false");
}

function boot(autoPasskey: boolean, conditional: boolean) {
  const begins: BeginCall[] = [];
  const gets: GetCall[] = [];
  const held: HeldGet[] = [];
  const listeners: Array<() => void> = [];
  const status = { hidden: true, textContent: "" };
  let focusCount = 0;
  let overlaps = 0;
  let inFlight = 0;
  let userActivated = false;
  let modalWithoutActivation = 0;
  const username = {
    value: "ada@example.com",
    focus() {
      focusCount += 1;
    },
  };
  const button = {
    addEventListener(type: string, listener: () => void) {
      if (type !== "click") throw new Error(`unexpected event ${type}`);
      listeners.push(listener);
    },
  };
  const document = {
    getElementById(id: string) {
      if (id === "username") return username;
      if (id === "passkey-login") return button;
      if (id === "passkey-status") return status;
      return null;
    },
    querySelector(selector: string) {
      if (selector === 'input[name="username"]') return username;
      if (selector === 'input[name="csrf_token"]') return { value: "csrf" };
      return null;
    },
  };
  const PublicKeyCredential = {
    isConditionalMediationAvailable: () => Promise.resolve(conditional),
  };
  const window = {
    PublicKeyCredential,
    location: { href: "" },
  };
  const fetchImpl = (url: string, init?: { body?: string; signal?: AbortSignal | null }) => {
    if (url !== "/login/passkey/begin") return Promise.reject(new Error(`unexpected fetch ${url}`));
    const signal = init?.signal ?? null;
    const body = JSON.parse(init?.body ?? "{}") as { conditional?: boolean };
    return new Promise<Response>((resolve, reject) => {
      const fail = () => reject(new DOMException("The operation was aborted.", "AbortError"));
      if (signal?.aborted) {
        fail();
        return;
      }
      const onAbort = () => fail();
      signal?.addEventListener("abort", onAbort, { once: true });
      begins.push({
        conditional: !!body.conditional,
        signal,
        release(payload = BEGIN_BODY) {
          if (signal?.aborted) return;
          signal?.removeEventListener("abort", onAbort);
          resolve(new Response(JSON.stringify(payload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }));
        },
      });
    });
  };
  const credentialsGet = (options: { mediation?: string; signal?: AbortSignal; publicKey?: { challenge?: ArrayBuffer } }) => {
    if (options.mediation !== "conditional" && !userActivated) modalWithoutActivation += 1;
    if (inFlight > 0) {
      overlaps += 1;
      return Promise.reject(new DOMException("A request is already pending.", "InvalidStateError"));
    }
    inFlight += 1;
    gets.push({
      mediation: options.mediation,
      signal: options.signal,
      challenge: options.publicKey?.challenge,
    });
    return new Promise((_resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        inFlight -= 1;
        fn();
      };
      const onAbort = () => {
        queueMicrotask(() => {
          finish(() => reject(new DOMException("The operation was aborted.", "AbortError")));
        });
      };
      if (options.signal?.aborted) onAbort();
      else options.signal?.addEventListener("abort", onAbort, { once: true });
      held.push({
        reject: (error: unknown) => finish(() => reject(error)),
      });
    });
  };
  const run = new Function(
    "window",
    "document",
    "navigator",
    "fetch",
    "PublicKeyCredential",
    passkeyScript(autoPasskey),
  );
  run(window, document, { credentials: { get: credentialsGet } }, fetchImpl, PublicKeyCredential);
  return {
    begins,
    gets,
    held,
    status,
    press() {
      userActivated = true;
      if (listeners.length !== 1) throw new Error(`expected 1 click listener, found ${listeners.length}`);
      listeners[0]();
    },
    get focusCount() {
      return focusCount;
    },
    get overlaps() {
      return overlaps;
    },
    get modalWithoutActivation() {
      return modalWithoutActivation;
    },
  };
}

describe("Atrium login passkey ceremony", () => {
  test("keeps one AbortController and does not modal-get on load", () => {
    const html = readFileSync(LOGIN_HTML, "utf8");
    expect(html.match(/new AbortController\(\)/g)).toHaveLength(1);
    expect(html).toContain("controller.abort()");
    expect(html).toContain("signal: controller.signal");
    expect(html).toContain("if(autoPasskey) focusUsername();");
    expect(html).toContain("if(ok && !modalFromClick) signIn(true);");
    expect(html).not.toContain("}) signIn(false);");
  });

  test("passkey=1 focuses the username field and stays on the conditional get", async () => {
    const page = boot(true, true);
    await settle();
    expect(page.focusCount).toBeGreaterThan(0);
    expect(page.begins.map((call) => call.conditional)).toEqual([true]);
    expect(page.gets).toHaveLength(0);
    expect(page.modalWithoutActivation).toBe(0);
    page.begins[0].release();
    await settle();
    expect(page.gets).toHaveLength(1);
    expect(page.gets[0].mediation).toBe("conditional");
    expect(page.gets[0].signal).toBeInstanceOf(AbortSignal);
    expect(page.gets[0].challenge?.byteLength).toBeGreaterThan(0);
    expect(page.gets[0].signal?.aborted).toBe(false);
    expect(page.overlaps).toBe(0);
    expect(page.modalWithoutActivation).toBe(0);
    expect(page.status.hidden).toBe(true);
  });

  test("passkey=1 does not call get when conditional mediation is unavailable", async () => {
    const page = boot(true, false);
    await settle();
    expect(page.focusCount).toBeGreaterThan(0);
    expect(page.begins).toHaveLength(0);
    expect(page.gets).toHaveLength(0);
    expect(page.modalWithoutActivation).toBe(0);
    expect(page.status.hidden).toBe(true);
  });

  test("the passkey button aborts the conditional get before the modal get", async () => {
    const page = boot(false, true);
    await settle();
    page.begins[0].release();
    await settle();
    expect(page.gets).toHaveLength(1);
    expect(page.gets[0].mediation).toBe("conditional");
    const conditionalSignal = page.gets[0].signal;

    page.press();
    expect(conditionalSignal?.aborted).toBe(true);
    expect(page.gets).toHaveLength(1);
    expect(page.overlaps).toBe(0);

    await settle();
    const modalBegin = page.begins.find((call) => !call.conditional && !call.signal?.aborted);
    if (!modalBegin) throw new Error("modal begin did not start after the conditional get aborted");
    expect(page.gets).toHaveLength(1);
    expect(page.status.textContent).toBe(WAITING);
    modalBegin.release();
    await settle();

    expect(page.overlaps).toBe(0);
    expect(page.gets).toHaveLength(2);
    expect(page.gets[1].mediation).toBeUndefined();
    expect(page.gets[1].signal?.aborted).toBe(false);
    expect(page.gets[1].signal).not.toBe(conditionalSignal);
    expect(page.modalWithoutActivation).toBe(0);
    expect(page.status.textContent).toBe(WAITING);
    expect(page.status.textContent).not.toMatch(/abort|pending/i);
  });

  test("a second click during abort does not start two modal gets", async () => {
    const page = boot(false, true);
    await settle();
    page.press();
    page.press();
    await settle();

    const live = page.begins.filter((call) => !call.signal?.aborted);
    expect(page.begins[0].conditional).toBe(true);
    expect(page.begins[0].signal?.aborted).toBe(true);
    expect(live).toHaveLength(1);
    expect(live[0].conditional).toBe(false);
    expect(page.gets).toHaveLength(0);
    expect(page.overlaps).toBe(0);

    live[0].release();
    await settle();
    expect(page.gets).toHaveLength(1);
    expect(page.gets[0].mediation).toBeUndefined();
    expect(page.overlaps).toBe(0);
    expect(page.modalWithoutActivation).toBe(0);
    expect(page.status.textContent).toBe(WAITING);
  });

  test("conditional dismissal stays quiet and a modal cancellation is shown", async () => {
    const conditional = boot(false, true);
    await settle();
    conditional.begins[0].release();
    await settle();
    conditional.held[0].reject(new DOMException("not now", "NotAllowedError"));
    await settle();
    expect(conditional.status.hidden).toBe(true);
    expect(conditional.status.textContent).toBe("");
    expect(conditional.overlaps).toBe(0);

    const modal = boot(false, false);
    await settle();
    modal.press();
    await settle();
    expect(modal.begins).toHaveLength(1);
    expect(modal.begins[0].conditional).toBe(false);
    modal.begins[0].release();
    await settle();
    expect(modal.gets).toHaveLength(1);
    expect(modal.modalWithoutActivation).toBe(0);
    modal.held[0].reject(new DOMException("The operation either timed out or was not allowed.", "NotAllowedError"));
    await settle();
    expect(modal.status.hidden).toBe(false);
    expect(modal.status.textContent).toBe("The operation either timed out or was not allowed.");
    expect(modal.overlaps).toBe(0);
  });
});
