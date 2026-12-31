import "@tanstack/react-start/server-only";

/** Cookies the API set for this session. They stay on the server. */
export type Jar = Record<string, string>;

export function readCookies(header: string | null): Jar {
  const jar: Jar = {};
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0) jar[part.slice(0, at).trim()] = part.slice(at + 1).trim();
  }
  return jar;
}

export const cookieHeader = (jar: Jar) =>
  Object.entries(jar)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");

type Change = { name: string; value: string | null };

function readSetCookie(line: string): Change | null {
  const [pair = "", ...attributes] = line.split(";");
  const at = pair.indexOf("=");
  if (at < 1) return null;
  const gone = attributes.some((attribute) => /^\s*max-age\s*=\s*(0|-\d+)\s*$/i.test(attribute));
  const value = pair.slice(at + 1).trim();
  return { name: pair.slice(0, at).trim(), value: gone || !value ? null : value };
}

/**
 * The API clears a cookie on several paths and may set it in the same answer, so a value wins over
 * a removal wherever each one appears.
 */
export function cookieChanges(lines: string[]): Map<string, string | null> {
  const changes = new Map<string, string | null>();
  for (const line of lines) {
    const change = readSetCookie(line);
    if (!change) continue;
    if (change.value !== null || !changes.has(change.name)) changes.set(change.name, change.value);
  }
  return changes;
}

export function applyChanges(jar: Jar, changes: Map<string, string | null>): Jar {
  const next = { ...jar };
  for (const [name, value] of changes) {
    if (value === null) delete next[name];
    else next[name] = value;
  }
  return next;
}
