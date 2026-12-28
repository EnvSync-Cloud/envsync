export type DirectEntry = { key: string; value: string };

export const emptyDirectEntry = (): DirectEntry => ({ key: "", value: "" });

export function mapDirectEntries(entries: DirectEntry[]) {
  return entries
    .filter((entry) => entry.key.trim())
    .map((entry) => ({
      key: entry.key.trim().toUpperCase(),
      proposed_value: entry.value,
      operation: "CREATE" as const,
    }));
}
