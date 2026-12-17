export function isVaultScopeDenied(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; body?: { code?: unknown } };
  return (record.body?.code ?? record.code) === "VAULT_SCOPE_DENIED";
}
