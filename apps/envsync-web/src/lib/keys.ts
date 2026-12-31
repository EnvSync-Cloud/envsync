import type { KeyKind } from "@/server/keys.server";

import { count, formatNumber } from "./format";
import { splitAddress } from "./org-address";
import { texts } from "./search";

export type { KeyKind };
export type Operation = "CREATE" | "UPDATE" | "DELETE";
/** One key to save. `value` is missing when it is deleted. */
export type KeyEdit = { key: string; operation: Operation; value?: string };
export type KeyChange = KeyEdit & { kind: KeyKind };

export const KEY_LENGTH = 255;
export const VALUE_LENGTH = 10_000;
/** The most the API takes in one save. */
export const BATCH = 100;
export const keyPattern = /^[A-Z][A-Z0-9_]*$/;

export const one = (kind: KeyKind) => (kind === "secrets" ? "secret" : "variable");
export const otherKind = (kind: KeyKind): KeyKind => (kind === "secrets" ? "variables" : "secrets");
export const countKeys = (total: number, kind: KeyKind) => count(total, one(kind));
export const toKeyName = (text: string) => text.toUpperCase().replace(/[\s-]+/g, "_");

export function keyProblem(key: string) {
  if (!key.trim()) return "Give it a key.";
  if (key.length > KEY_LENGTH) return `Keys stop at ${KEY_LENGTH} characters.`;
  return keyPattern.test(key)
    ? null
    : "Start with a letter, then use only capital letters, numbers and underscores.";
}

export function valueProblem(value: string) {
  if (!value.trim()) return "Give it a value.";
  return value.length > VALUE_LENGTH ? `Values stop at ${formatNumber(VALUE_LENGTH)} characters.` : null;
}

export const clashProblem = (key: string, taken: KeyKind, environment: string) =>
  `${key} is already a ${one(taken)} in ${environment}. One environment can't hold it as both.`;

type Env = { id: string; name: string };
type Stored = { key: string; at: string; value?: string };
/** `group` is the same number wherever the value is the same, and null when that isn't known. */
export type KeyCell<E extends Env = Env> = { env: E; item: Stored | null; group: number | null; joins: boolean };
export type KeyRow<E extends Env = Env> = {
  key: string;
  cells: KeyCell<E>[];
  missing: E[];
  /** How many different values there are. Zero when that isn't known. */
  distinct: number;
};

export function compareKeys<E extends Env>(places: readonly { env: E; keys: readonly Stored[] }[]): KeyRow<E>[] {
  const sets = places.map(({ env, keys }) => ({ env, keys: new Map(keys.map((item) => [item.key, item])) }));
  const names = [...new Set(sets.flatMap(({ keys }) => [...keys.keys()]))].sort((a, b) => a.localeCompare(b));
  return names.map((key) => {
    const values: string[] = [];
    let before: number | null = null;
    const cells = sets.map(({ env, keys }) => {
      const item = keys.get(key) ?? null;
      let group: number | null = null;
      if (item?.value !== undefined) {
        group = values.indexOf(item.value);
        if (group < 0) group = values.push(item.value) - 1;
      }
      const joins = group !== null && group === before;
      before = group;
      return { env, item, group, joins };
    });
    const missing = cells.filter(({ item }) => !item).map(({ env }) => env);
    return { key, cells, missing, distinct: values.length };
  });
}

export function rowInWords({ missing, cells, distinct }: KeyRow) {
  if (missing.length > 2) return `Missing in ${missing.length} environments`;
  if (missing.length) return `Missing in ${missing.map(({ name }) => name).join(" and ")}`;
  if (cells.length === 1) return "One environment";
  if (!distinct) return "Set everywhere";
  return distinct === 1 ? "Same everywhere" : `${distinct} values`;
}

export function cellInWords({ cells }: KeyRow, index: number) {
  const { env, item, group, joins } = cells[index]!;
  if (!item) return `Missing in ${env.name}`;
  if (group === null || index === 0) return `${env.name}: set`;
  if (joins) return `${env.name}: same value as ${cells[index - 1]!.env.name}`;
  const earlier = cells.slice(0, index);
  if (earlier.some((cell) => cell.group === group)) return `${env.name}: same as an earlier environment`;
  return `${env.name}: ${earlier.some((cell) => cell.item) ? "a different value" : "set"}`;
}

export type KeysSearch = {
  env?: string;
  key?: string;
  view?: "compare";
  create?: true;
  import?: true;
};
export function keysSearch(search: Record<string, unknown>): KeysSearch {
  return {
    ...texts("env", "key")(search),
    ...(search.view === "compare" && { view: "compare" }),
    ...(search.create ? { create: true } : {}),
    ...(search.import ? { import: true } : {}),
  };
}

/** Session slot for one environment's secret names. The names are not values. */
export const secretSlot = (projectId: string, envId: string) => `${projectId}\n${envId}`;

/** The slot for a secrets document, or null when this address isn't one. */
export function secretNamesSlot(pathname: string, env: string | null): string | null {
  if (!env) return null;
  const match = /^\/projects\/([^/]+)\/secrets$/.exec(splitAddress(pathname).path);
  if (!match?.[1]) return null;
  let projectId = match[1];
  try {
    projectId = decodeURIComponent(projectId);
  } catch {
    // Keep the raw segment when the encoding is broken.
  }
  return secretSlot(projectId, env);
}

/** Applies creates and deletes to secret names. Values never enter this list. */
export function nextSecretNames(
  current: readonly string[],
  edits: readonly { key: string; operation: string }[],
) {
  const names = new Set(current);
  for (const { key, operation } of edits) {
    if (!key) continue;
    if (operation === "DELETE") names.delete(key);
    else names.add(key);
  }
  return [...names].sort();
}
