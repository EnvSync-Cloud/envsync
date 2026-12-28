export const CONTROL_FLAG_IDS = [
  "agentic_vault",
  "agent_chat",
  "mcp_server",
  "project_integrations",
] as const;

export type ControlFlagId = (typeof CONTROL_FLAG_IDS)[number];

export type FeatureKind = "sku" | "control";

export type FeatureCatalogItem = {
  id: string;
  label: string;
  limitKey?: string;
  kind: FeatureKind;
};

export const FEATURE_CATALOG: FeatureCatalogItem[] = [
  { id: "change_requests", label: "Change requests", limitKey: "change_requests", kind: "sku" },
  { id: "point_in_time", label: "Point in time", limitKey: "point_in_time", kind: "sku" },
  { id: "byok_secrets", label: "BYOK secrets", limitKey: "byok_secrets", kind: "sku" },
  { id: "certificates", label: "Certificates", limitKey: "certificates", kind: "sku" },
  { id: "oidc", label: "Workload OIDC", kind: "sku" },
  { id: "saml", label: "SAML SSO", kind: "sku" },
  { id: "rotation", label: "Secret rotation", limitKey: "rotation", kind: "sku" },
  { id: "dynamic_secrets", label: "Dynamic secrets", kind: "sku" },
  { id: "log_forwarding", label: "Log forwarding", kind: "sku" },
  { id: "integrations", label: "Integrations", limitKey: "integrations", kind: "sku" },
  { id: "kms", label: "Key management", kind: "sku" },
  { id: "agentic_vault", label: "Agent Vault", kind: "control" },
  { id: "agent_chat", label: "Agent chat", kind: "control" },
  { id: "mcp_server", label: "MCP server", kind: "control" },
  { id: "project_integrations", label: "Project integrations", kind: "control" },
];

export const HOSTED_CONTROL_FLAG_NOTE =
  "On hosted Enterprise these four flags are platform overlays (add-ons). They are not granted by the Enterprise plan name. Self-host Enterprise certificates include them.";

export const SELFHOST_CONTROL_FLAG_NOTE =
  "Self-host Enterprise certificates include these four flags.";

export type FeatureSource = "plan" | "preview" | "overlay" | "off";

export function controlFlagBadgeLabel(source: FeatureSource, hosted: boolean): string {
  if (source === "off") return "Off";
  return hosted ? "Overlay" : "Included";
}

export function resolveFeatureSource(
  id: string,
  limitKey: string | undefined,
  overlay: string[],
  features: string[],
  limits: Record<string, unknown> | undefined,
  kind: FeatureKind,
): FeatureSource {
  if (overlay.includes(id)) return kind === "control" ? "overlay" : "preview";
  if (features.includes(id)) return kind === "control" ? "overlay" : "plan";
  if (limitKey && limits?.[limitKey] === true) return "plan";
  return "off";
}

export function isControlFlagId(id: string): id is ControlFlagId {
  return (CONTROL_FLAG_IDS as readonly string[]).includes(id);
}
