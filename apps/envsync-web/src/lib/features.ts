/** Features someone has to be entitled to. The rest are decided by a feature flag alone. */
const ENTITLED = new Set([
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

export type FlagSnapshot = {
  flags: Record<string, { enabled: boolean; defaulted?: boolean }>;
  degraded: boolean;
};

/**
 * What is switched on for this organization, by the rules the API's own `flagGuard` follows. A flag
 * can only take an entitled feature away. With no flag service, the entitlements decide.
 */
export function activeFeatures(entitled: readonly string[], snapshot: FlagSnapshot | null) {
  const flags = snapshot && !snapshot.degraded ? Object.entries(snapshot.flags) : [];
  const decided = flags.filter(([, flag]) => !flag.defaulted);
  const off = new Set(decided.filter(([, flag]) => !flag.enabled).map(([name]) => name));
  const on = decided.filter(([name, flag]) => flag.enabled && !ENTITLED.has(name));
  return [...new Set([...entitled.filter((name) => !off.has(name)), ...on.map(([name]) => name)])];
}
