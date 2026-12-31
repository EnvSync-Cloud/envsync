import type { Change } from "@/components/ui/marks";

/** A key that differs between two moments. The values are there for variables only. */
export type ChangedKey = { key: string; change: Change; before?: string; after?: string };

type Values = ReadonlyMap<string, string>;

/** What changes when `before` becomes `after`. Secrets are compared as the locked text the API stores. */
export function changedKeys(before: Values, after: Values, withValues: boolean): ChangedKey[] {
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => a.localeCompare(b));
  return keys.flatMap((key) => {
    const was = before.get(key);
    const next = after.get(key);
    if (was === next) return [];
    const change: Change = was === undefined ? "CREATE" : next === undefined ? "DELETE" : "UPDATE";
    return [withValues ? { key, change, before: was, after: next } : { key, change }];
  });
}
