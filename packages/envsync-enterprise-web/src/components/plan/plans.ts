import type { Access } from "@shell/lib/access";

export { planName } from "@shell/lib/plans";

type Feature = {
  name: string;
  note: string;
  /** The lowest plan that has it. */
  plan: "plus" | "enterprise";
  on: (can: Access) => boolean;
};

/** What each plan opens. Mirrors `plan.catalog.ts` in the API, and a test compares the two. */
export const planFeatures: Feature[] = [
  {
    name: "Change requests",
    note: "Someone approves before a change applies",
    plan: "plus",
    on: (can) => can.planned("change_requests"),
  },
  {
    name: "Recovery",
    note: "Go back to any moment",
    plan: "plus",
    on: (can) => can.planned("point_in_time"),
  },
  {
    name: "Integrations",
    note: "Send values to other services",
    plan: "plus",
    on: (can) => can.has("integrations"),
  },
  {
    name: "Rotation",
    note: "Secrets that change by themselves",
    plan: "plus",
    on: (can) => can.has("rotation"),
  },
  {
    name: "Single sign-on",
    note: "Company accounts and keyless sign-in",
    plan: "plus",
    on: (can) => can.has("saml") && can.has("oidc"),
  },
  {
    name: "A key only you hold",
    note: "EnvSync can't read those secrets",
    plan: "plus",
    on: (can) => can.planned("byok_secrets"),
  },
  {
    name: "Certificates",
    note: "Your own certificate authority",
    plan: "enterprise",
    on: (can) => can.planned("certificates"),
  },
  {
    name: "Temporary passwords",
    note: "Database access that ends by itself",
    plan: "enterprise",
    on: (can) => can.has("dynamic_secrets"),
  },
  {
    name: "Log forwarding",
    note: "A copy of the activity log",
    plan: "enterprise",
    on: (can) => can.has("log_forwarding"),
  },
  {
    name: "Key management",
    note: "The organization key in your cloud",
    plan: "enterprise",
    on: (can) => can.has("kms"),
  },
];

export const addOns = [
  { feature: "agentic_vault", name: "Agent Access", note: "Agents run with keys they never see" },
  {
    feature: "agent_chat",
    name: "Threads and AI providers",
    note: "Talk to a model and share model keys",
  },
  { feature: "mcp_server", name: "MCP server", note: "Apps like Claude Code can connect" },
  {
    feature: "project_integrations",
    name: "Project integrations",
    note: "Send a project's values to other services",
  },
];
