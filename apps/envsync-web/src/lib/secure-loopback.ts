/**
 * Browsers only expose Web Crypto on a secure context. `http://localhost` is one.
 * `http://app.lvh.me` is not, even though it resolves to loopback, so `crypto.subtle`
 * and `crypto.randomUUID` are missing and a DPoP proof cannot be signed.
 * `http://app.localhost` is the same Vite server and is a secure context.
 */
const LOOPBACK_ALIAS = /\.lvh\.me$/;

export function secureLoopbackUrl(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || !LOOPBACK_ALIAS.test(url.hostname)) return null;
  url.hostname = url.hostname.replace(LOOPBACK_ALIAS, ".localhost");
  return url.href === href ? null : url.href;
}

/** Navigates before the page reads or strips the fragment. Returns true when a move was started. */
export function moveToSecureLoopback(): boolean {
  if (typeof window === "undefined") return false;
  const next = secureLoopbackUrl(window.location.href);
  if (!next) return false;
  window.location.replace(next);
  return true;
}
