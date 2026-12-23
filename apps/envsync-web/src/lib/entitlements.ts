/** SKU / control keys that live on whoami `features` as well as Flagsmith. */
const ENTITLEMENT_FLAG_KEYS = new Set([
  "management",
  "oidc",
  "saml",
  "rotation",
  "dynamic_secrets",
  "log_forwarding",
  "integrations",
  "multi_org",
  "kms",
  "agentic_vault",
  "agent_chat",
  "mcp_server",
  "project_integrations",
]);

export function isEntitlementFlag(flag: string): boolean {
  return ENTITLEMENT_FLAG_KEYS.has(flag);
}

export function hasEntitledFeature(
  user: { features?: readonly string[] } | null | undefined,
  feature?: string,
): boolean {
  if (!feature) return true;
  return Boolean(user?.features?.includes(feature));
}
