/** The sample organization in the dashboard demo. Nothing here is a real key or person. */

import type { ServiceName } from "@/components/dashboard/icon-paths";

export type EnvName = "Development" | "Staging" | "Production";
export type Tone = "good" | "warn" | "bad" | "plain";

export const PEOPLE = {
  priya: "Priya Nair",
  ravi: "Ravi Menon",
  meera: "Meera Joshi",
  tomas: "Tomás Álvarez",
  hana: "Hana Okafor",
};

const { priya, ravi, meera, tomas, hana } = PEOPLE;

interface StoredKey {
  key: string;
  value?: string;
  who: string;
  when: string;
}

export const VARIABLES: StoredKey[] = [
  { key: "CHECKOUT_TIMEOUT_MS", value: "8000", who: ravi, when: "Nov 12" },
  { key: "DEFAULT_CURRENCY", value: "INR", who: priya, when: "May 31" },
  { key: "IMAGE_CDN_URL", value: "https://img-dev.kettle.example", who: ravi, when: "5 hr ago" },
  { key: "LOG_LEVEL", value: "debug", who: priya, when: "May 31" },
  { key: "MAX_CART_ITEMS", value: "40", who: priya, when: "May 31" },
  { key: "NEW_CART", value: "on", who: ravi, when: "6 days ago" },
  { key: "PUBLIC_URL", value: "https://dev.kettle.example", who: priya, when: "May 31" },
];

export const SECRETS: StoredKey[] = [
  { key: "ALGOLIA_ADMIN_KEY", who: meera, when: "Oct 29" },
  { key: "DATABASE_URL", who: priya, when: "May 31" },
  { key: "IMGIX_TOKEN", who: ravi, when: "5 hr ago" },
  { key: "REDIS_URL", who: ravi, when: "Nov 25" },
  { key: "RESEND_API_KEY", who: meera, when: "13 days ago" },
  { key: "S3_SECRET_KEY", who: priya, when: "May 31" },
  { key: "SENTRY_AUTH_TOKEN", who: priya, when: "May 31" },
  { key: "SESSION_SECRET", who: priya, when: "May 31" },
  { key: "STRIPE_KEY_OLD", who: priya, when: "May 31" },
  { key: "STRIPE_SECRET_KEY", who: ravi, when: "3 days ago" },
  { key: "STRIPE_WEBHOOK_SECRET", who: ravi, when: "3 days ago" },
];

/** What a hidden value turns into when someone shows it. */
export const MADE_UP_VALUE = "made-up-value";

export type RequestStatus =
  "pending" | "applying" | "approved" | "rejected" | "failed" | "cancelled";

export interface Change {
  key: string;
  kind: "Secret" | "Variable";
  /** Left out for a secret, whose values stay hidden. */
  before?: string;
  after?: string;
  what: "Added" | "Changed" | "Deleted";
}

export interface ChangeRequest {
  id: string;
  project: string;
  /** Set when the request carries values over from another environment. */
  from?: EnvName;
  title: string;
  status: RequestStatus;
  by: string;
  through?: string;
  asked: string;
  message: string;
  note?: { text: string; tone?: "bad"; again?: boolean };
  /** Who closed it and when, for requests that are already closed. */
  closed?: string;
  changes: Change[];
}

export const REQUESTS: ChangeRequest[] = [
  {
    id: "agent",
    project: "storefront",
    title: "Agent change request",
    status: "pending",
    by: ravi,
    through: "Claude Code",
    asked: "4 min ago",
    message: "Opened by an agent client. Approve it on the dashboard.",
    note: {
      text: "An agent opened this. It holds until a person decides, and nothing has changed yet.",
    },
    changes: [{ key: "STRIPE_KEY_OLD", kind: "Secret", what: "Deleted" }],
  },
  {
    id: "timeout",
    project: "storefront",
    title: "Give checkout more time",
    status: "pending",
    by: ravi,
    asked: "47 min ago",
    message:
      "Slow banks need more than three seconds. Staging has run on 8000 since November and nothing timed out.",
    changes: [
      {
        key: "CHECKOUT_TIMEOUT_MS",
        kind: "Variable",
        what: "Changed",
        before: "3000",
        after: "8000",
      },
      { key: "CHECKOUT_RETRIES", kind: "Variable", what: "Added", after: "2" },
    ],
  },
  {
    id: "tax",
    project: "billing-api",
    from: "Staging",
    title: "Ship the new tax rules",
    status: "pending",
    by: tomas,
    asked: "Yesterday",
    message: "Finance checked twelve invoices on staging.",
    changes: [
      { key: "TAX_RULES_VERSION", kind: "Variable", what: "Changed", before: "1", after: "2" },
      { key: "REFUND_WINDOW_DAYS", kind: "Variable", what: "Changed", before: "14", after: "30" },
      { key: "INVOICE_LOCALE", kind: "Variable", what: "Added", after: "en-IN" },
    ],
  },
  {
    id: "push",
    project: "mobile-app",
    title: "Renew the push certificate key",
    status: "failed",
    by: meera,
    asked: "2 days ago",
    message: "The old one ends on the 31st.",
    note: {
      text: "It was approved but couldn't be applied. Nothing changed.",
      tone: "bad",
      again: true,
    },
    closed: `Failed by ${priya}, Yesterday`,
    changes: [{ key: "PUSH_CERTIFICATE_KEY", kind: "Secret", what: "Changed" }],
  },
  {
    id: "stripe",
    project: "storefront",
    title: "New Stripe key",
    status: "approved",
    by: ravi,
    asked: "2 days ago",
    message: "New Stripe key, old one kept for a week.",
    closed: `Approved by ${priya}, 2 days ago`,
    changes: [
      { key: "STRIPE_SECRET_KEY", kind: "Secret", what: "Added" },
      { key: "STRIPE_WEBHOOK_SECRET", kind: "Secret", what: "Added" },
    ],
  },
  {
    id: "debug",
    project: "storefront",
    title: "Turn on debug logs",
    status: "rejected",
    by: tomas,
    asked: "6 days ago",
    message: "Only for an hour.",
    note: {
      text: `${priya} rejected this. Debug logs print customer addresses. Use staging for this one.`,
      tone: "bad",
    },
    changes: [
      { key: "LOG_LEVEL", kind: "Variable", what: "Changed", before: "warn", after: "debug" },
    ],
  },
  {
    id: "limit",
    project: "storefront",
    title: "Raise the cart limit",
    status: "cancelled",
    by: tomas,
    asked: "Yesterday",
    message: "To 60, like staging.",
    closed: `Cancelled by ${tomas}, Yesterday`,
    changes: [
      { key: "MAX_CART_ITEMS", kind: "Variable", what: "Changed", before: "40", after: "60" },
    ],
  },
];

export const ENVIRONMENTS: {
  name: EnvName;
  secrets: number;
  variables: number;
  changes: string;
  badge?: { text: string; tone: Tone };
  last: string;
  who: string;
  missing?: number;
}[] = [
  {
    name: "Development",
    secrets: 11,
    variables: 7,
    changes: "Apply right away",
    badge: { text: "Default", tone: "plain" },
    last: "Preview images",
    who: `${ravi}, 5 hr ago`,
  },
  {
    name: "Staging",
    secrets: 9,
    variables: 6,
    changes: "Apply right away",
    last: "Raise the cart limit",
    who: `${tomas}, Yesterday`,
    missing: 3,
  },
  {
    name: "Production",
    secrets: 10,
    variables: 6,
    changes: "Someone approves first",
    badge: { text: "Protected", tone: "good" },
    last: "New Stripe key, old one kept for a week",
    who: `${priya}, 2 days ago`,
    missing: 2,
  },
];

export const RECENT = [
  { who: ravi, what: "Preview images", where: "Development, 1 secret", when: "5 hr ago" },
  { who: ravi, what: "Preview images", where: "Development, 1 variable", when: "5 hr ago" },
  { who: tomas, what: "Raise the cart limit", where: "Staging, 1 variable", when: "Yesterday" },
  {
    who: priya,
    what: "New Stripe key, old one kept for a week",
    where: "Production, 2 secrets",
    when: "2 days ago",
  },
  { who: ravi, what: "Try the new Stripe key", where: "Staging, 2 secrets", when: "2 days ago" },
  {
    who: ravi,
    what: "Try the new Stripe key",
    where: "Development, 2 secrets",
    when: "3 days ago",
  },
];

/** Newest first. `adds` is what going back past a snapshot takes away again. */
export const SNAPSHOTS = [
  { title: "Preview images", who: ravi, when: "Current", date: "Now", adds: ["IMGIX_TOKEN"] },
  {
    title: "Try the new Stripe key",
    who: ravi,
    when: "3 days ago",
    date: "Dec 26",
    at: "Dec 26 at 4:51 PM",
    id: "54795058",
    adds: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
  },
  {
    title: "Order emails go through Resend",
    who: meera,
    when: "13 days ago",
    date: "Dec 16",
    at: "Dec 16 at 3:51 PM",
    id: "2c1f07ae",
    adds: ["RESEND_API_KEY"],
  },
  {
    title: "Redis for sessions",
    who: ravi,
    when: "Nov 25",
    date: "Nov 25",
    at: "Nov 25 at 4:51 PM",
    id: "9b30e6d2",
    adds: ["REDIS_URL"],
  },
  {
    title: "Search goes through Algolia",
    who: meera,
    when: "Oct 29",
    date: "Oct 29",
    at: "Oct 29 at 4:51 PM",
    id: "71d4c8f5",
    adds: ["ALGOLIA_ADMIN_KEY"],
  },
  {
    title: "First push",
    who: priya,
    when: "May 31",
    date: "May 31",
    at: "May 31 at 4:51 PM",
    id: "0a6e93b1",
    adds: [
      "DATABASE_URL",
      "S3_SECRET_KEY",
      "SENTRY_AUTH_TOKEN",
      "SESSION_SECRET",
      "STRIPE_KEY_OLD",
    ],
  },
];

export const PROJECTS: {
  name: string;
  text: string;
  last: string;
  who: string;
  where: string;
  envs: EnvName[];
  keys?: number;
}[] = [
  {
    name: "storefront",
    text: "The shop, the cart and the checkout",
    last: "Preview images",
    who: ravi,
    where: "Development, 5 hr ago",
    envs: ["Development", "Staging", "Production"],
  },
  {
    name: "billing-api",
    text: "Invoices, refunds and tax",
    last: "Tax rules, version 2",
    who: tomas,
    where: "Staging, Yesterday",
    envs: ["Development", "Staging", "Production"],
  },
  {
    name: "mobile-app",
    text: "The iOS and Android apps",
    last: "First push",
    who: meera,
    where: "Development, Sep 22",
    envs: ["Development", "Production"],
    keys: 10,
  },
  {
    name: "data-exports",
    text: "Nightly files for the finance team",
    last: "First push",
    who: hana,
    where: "Development, 21 days ago",
    envs: ["Development"],
    keys: 3,
  },
];

export type LogKind = "create" | "update" | "delete" | "view" | "cli" | "auth";
type LogLine = [at: string, kind: LogKind, who: string, did: string, to: string];

export const ACTIVITY: { day: string; lines: LogLine[] }[] = [
  {
    day: "Today",
    lines: [
      [
        "4:47 PM",
        "create",
        ravi,
        "Change Request Created",
        "Agent change request, through Claude Code",
      ],
      ["4:13 PM", "cli", ravi, "Executed CLI command", "envsync run -- npm start"],
      ["4:04 PM", "create", ravi, "Change Request Created", "Give checkout more time"],
      ["1:51 PM", "cli", meera, "Executed CLI command", "envsync pull"],
      ["1:39 PM", "auth", meera, "Approved a device", "Chrome on macOS"],
      ["11:51 AM", "create", ravi, "Created secret", "IMGIX_TOKEN in Development"],
      ["11:51 AM", "update", ravi, "Updated variable", "IMAGE_CDN_URL in Development"],
      ["9:51 AM", "view", priya, "Viewed secret", "LEDGER_SIGNING_KEY in Staging"],
    ],
  },
  {
    day: "Yesterday",
    lines: [
      ["4:51 PM", "delete", tomas, "Change Request Cancelled", "Raise the cart limit"],
      ["3:51 PM", "create", tomas, "Change Request Created", "Ship the new tax rules"],
      ["3:51 PM", "create", tomas, "Change Request Created", "Raise the cart limit"],
      ["2:51 PM", "update", tomas, "Updated variable", "MAX_CART_ITEMS in Staging"],
      ["1:51 PM", "create", priya, "Created API key", "Nightly backup"],
      ["12:51 PM", "update", priya, "Regenerated API key", "Deploy bot"],
      ["10:51 AM", "create", tomas, "Created multiple variables", "3 keys in Staging"],
    ],
  },
  {
    day: "Sun, December 27",
    lines: [
      [
        "4:51 PM",
        "create",
        priya,
        "Created multiple secrets",
        "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET in Production",
      ],
      ["4:51 PM", "create", meera, "Change Request Created", "Renew the push certificate key"],
      ["4:51 PM", "update", priya, "Change Request Approved", "New Stripe key"],
      ["1:51 PM", "create", ravi, "Change Request Created", "New Stripe key"],
      ["12:51 PM", "create", tomas, "Created multiple variables", "3 keys in Development"],
    ],
  },
  {
    day: "Sat, December 26",
    lines: [
      [
        "6:51 PM",
        "create",
        ravi,
        "Created multiple secrets",
        "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET in Staging",
      ],
      [
        "4:51 PM",
        "create",
        ravi,
        "Created multiple secrets",
        "STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET in Development",
      ],
    ],
  },
];

export interface AccessGroupSample {
  name: string;
  project?: string;
  environment?: EnvName;
  connectors: { name: string; host: string; service?: ServiceName; waiting?: boolean }[];
  running: { who: string; device: string; left: string }[];
}

/** What one kind of agent may use. An agent started with a group reaches nothing else. */
export const ACCESS_GROUPS: AccessGroupSample[] = [
  {
    name: "Coding agents",
    project: "storefront",
    environment: "Development",
    connectors: [
      { name: "GitHub", host: "api.githubcopilot.com", service: "GitHub" },
      { name: "Linear", host: "api.linear.app" },
      { name: "Vercel", host: "mcp.vercel.com", service: "Vercel", waiting: true },
    ],
    running: [{ who: ravi, device: "ravi-mbp", left: "11 minutes left" }],
  },
  {
    name: "Research",
    connectors: [
      { name: "Firecrawl", host: "api.firecrawl.dev" },
      { name: "Notion", host: "mcp.notion.com", waiting: true },
    ],
    running: [],
  },
];

/** What agents wait for a person to answer. Without a `secret`, someone wants to start an agent. */
export interface AgentAsk {
  id: string;
  who: string;
  why: string;
  secret?: string;
  where?: string;
  facts: [name: string, value: string][];
}

export const AGENT_ASKS: AgentAsk[] = [
  {
    id: "start-tomas",
    who: tomas,
    why: "It gets nothing until you let it in.",
    facts: [
      ["Group", "Coding agents"],
      ["Can reach", "GitHub, Linear, Vercel"],
      ["Computer", "tomas-thinkpad"],
    ],
  },
  {
    id: "secret-helpdesk",
    who: "support-helper",
    why: "To read open tickets before it answers one",
    secret: "HELPDESK_TOKEN",
    where: "storefront, Development",
    facts: [
      ["Where", "storefront, Development"],
      ["Asked", "14 min ago"],
    ],
  },
  {
    id: "secret-stripe",
    who: "claude-on-ravis-laptop",
    why: "To look into a payment that failed this morning",
    secret: "STRIPE_SECRET_KEY",
    where: "storefront, Production",
    facts: [
      ["Where", "storefront, Production"],
      ["Asked", "38 min ago"],
    ],
  },
];

/** Stand-ins agents already hold. The agent sees the reference and never the value. */
export const REFERENCES = [
  { name: "Stripe for test orders", where: "storefront, Staging", reference: "ref_7c1e90" },
  { name: "Read the ledger", where: "billing-api, Staging", reference: "ref_b20f4d" },
];

export const AGENT_LIST: {
  name: string;
  machine?: boolean;
  uses: string;
  lasts: string;
  last: string;
  off?: boolean;
}[] = [
  { name: "claude-on-ravis-laptop", uses: "2 places", lasts: "15 minutes", last: "4 min ago" },
  { name: "support-helper", uses: "1 place", lasts: "30 minutes", last: "2 hr ago" },
  {
    name: "invoice-checks",
    machine: true,
    uses: "1 place",
    lasts: "10 minutes",
    last: "26 min ago",
  },
  { name: "old-migration-agent", uses: "Nothing", lasts: "15 minutes", last: "Nov 26", off: true },
];

export const AGENT_USES: {
  ago: string;
  agent: string;
  secret: string;
  project: string;
  environment: EnvName;
  why: string;
  refused?: boolean;
}[] = [
  {
    ago: "4 min ago",
    agent: "claude-on-ravis-laptop",
    secret: "STRIPE_KEY_OLD",
    project: "storefront",
    environment: "Production",
    why: "No rule for Production",
    refused: true,
  },
  {
    ago: "6 min ago",
    agent: "claude-on-ravis-laptop",
    secret: "STRIPE_SECRET_KEY",
    project: "storefront",
    environment: "Staging",
    why: "Rule for Staging",
  },
  {
    ago: "26 min ago",
    agent: "invoice-checks",
    secret: "LEDGER_SIGNING_KEY",
    project: "billing-api",
    environment: "Staging",
    why: "Rule for Staging",
  },
  {
    ago: "2 hr ago",
    agent: "support-helper",
    secret: "RESEND_API_KEY",
    project: "storefront",
    environment: "Production",
    why: "It may run with it, not read it",
    refused: true,
  },
  {
    ago: "5 hr ago",
    agent: "claude-on-ravis-laptop",
    secret: "REDIS_URL",
    project: "storefront",
    environment: "Development",
    why: "Rule for Development",
  },
];

/** `today` and `limit` are dollars. The limit is for one day. */
export const PROVIDERS: {
  name: string;
  models: string;
  project: string;
  today: number;
  limit: number;
  code: string;
  refused?: boolean;
}[] = [
  {
    name: "Shop assistant",
    models: "Anthropic, Large, Small",
    project: "storefront",
    today: 3.1,
    limit: 12,
    code: "No",
  },
  {
    name: "Finance checks",
    models: "OpenAI, Reasoning",
    project: "billing-api",
    today: 0.61,
    limit: 8,
    code: "Yes",
  },
  {
    name: "Trial key",
    models: "OpenAI, Trial",
    project: "Every project",
    today: 0,
    limit: 2,
    code: "No",
    refused: true,
  },
];

/** The last 14 days. `cost` is in dollars. */
export const MODEL_USE = [
  {
    model: "Large",
    caller: "claude-on-ravis-laptop",
    project: "storefront",
    calls: 453,
    cost: 27.61,
  },
  { model: "Small", caller: "support-helper", project: "storefront", calls: 1397, cost: 12.57 },
  { model: "Reasoning", caller: "invoice-checks", project: "billing-api", calls: 196, cost: 6.66 },
];
