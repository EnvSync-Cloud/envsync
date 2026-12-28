/** Masked list values are never written to an export file. */
export const MASKED_SECRET_VALUE = "********";

export function revealedSecretRows(
  vars: Array<{ key: string; value?: string | null }>,
): Array<{ key: string; value: string }> {
  const rows: Array<{ key: string; value: string }> = [];
  for (const variable of vars) {
    const value = variable.value ?? "";
    if (value.length === 0 || value === MASKED_SECRET_VALUE) continue;
    rows.push({ key: variable.key, value });
  }
  return rows;
}

export function secretExportDotenv(rows: Array<{ key: string; value: string }>): string {
  return rows.map((row) => `${row.key}=${row.value}`).join("\n");
}
