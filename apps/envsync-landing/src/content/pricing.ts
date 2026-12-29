import { LINKS, mailto } from "@/content/links";

export const PLANS = ["Developer", "Plus+", "Enterprise"] as const;
export type Plan = (typeof PLANS)[number];

export const PLUS = { included: 5, base: 18, extraPerPerson: 5, mostPeople: 30 };

/** The slider stops here and reads "40 or more". */
export const SLIDER_MOST = 40;

export const plusPrice = (people: number) =>
  PLUS.base + Math.max(0, people - PLUS.included) * PLUS.extraPerPerson;

export const planFor = (people: number): Plan =>
  people <= 3 ? "Developer" : people <= PLUS.mostPeople ? "Plus+" : "Enterprise";

export const PLAN_DETAILS: Record<
  Plan,
  { text: string; items: string[]; action: string; href: string }
> = {
  Developer: {
    text: "For you and two others.",
    items: ["5 projects", "SDK and command line", "Teams and roles", "14 days of activity"],
    action: "Start free",
    href: LINKS.start,
  },
  "Plus+": {
    text: "For a team with something in production.",
    items: [
      "Projects without a limit",
      "Change requests and history",
      "Rotation and integrations",
      "Single sign-on, 60 days of activity",
    ],
    action: "Ask for Plus+",
    href: mailto("Plus+ plan"),
  },
  Enterprise: {
    text: "For many teams, and an auditor.",
    items: [
      "People and organizations without a limit",
      "Temporary passwords and certificates",
      "The log sent to your own tools",
      "Your own key in your cloud",
    ],
    action: "Talk to us",
    href: mailto("Enterprise plan"),
  },
};

type Cell = string | boolean;

/** Cells follow the order of `PLANS`. */
export const COMPARISON: {
  title: string;
  rows: { name: string; note?: string; cells: [Cell, Cell, Cell] }[];
}[] = [
  {
    title: "How much",
    rows: [
      {
        name: "People",
        cells: ["3", "30", "No limit"],
      },
      {
        name: "Projects",
        cells: ["5", "No limit", "No limit"],
      },
      {
        name: "Organizations",
        cells: ["1", "3", "No limit"],
      },
      {
        name: "API keys",
        cells: ["2", "10", "No limit"],
      },
      {
        name: "Webhooks",
        cells: ["1", "5", "No limit"],
      },
      {
        name: "Activity log",
        cells: ["14 days", "60 days", "You choose"],
      },
    ],
  },
  {
    title: "Every day",
    rows: [
      {
        name: "Secrets and environments",
        cells: [true, true, true],
      },
      {
        name: "SDK and command line",
        cells: [true, true, true],
      },
      {
        name: "Teams and roles",
        cells: [true, true, true],
      },
      {
        name: "Integrations",
        note: "On Plus+, not with key stores in AWS, Google Cloud or Azure",
        cells: [false, true, true],
      },
    ],
  },
  {
    title: "Changes",
    rows: [
      {
        name: "Change requests",
        note: "Someone approves before a change applies",
        cells: [false, true, true],
      },
      {
        name: "History and going back",
        cells: [false, true, true],
      },
      {
        name: "Rotation",
        note: "Keys that change by themselves",
        cells: [false, true, true],
      },
    ],
  },
  {
    title: "Sign-in and security",
    rows: [
      {
        name: "Single sign-on",
        cells: [false, true, true],
      },
      {
        name: "Keyless sign-in for CI",
        cells: [false, true, true],
      },
      {
        name: "A key only you hold",
        note: "EnvSync can’t read those secrets",
        cells: [false, true, true],
      },
      {
        name: "Temporary database passwords",
        cells: [false, false, true],
      },
      {
        name: "Certificates",
        cells: [false, false, true],
      },
      {
        name: "Log forwarding",
        cells: [false, false, true],
      },
      {
        name: "Organization key in your cloud",
        cells: [false, false, true],
      },
    ],
  },
];

export const QUESTIONS: { ask: string; answer: string }[] = [
  {
    ask: "How do I move to Plus+?",
    answer:
      "Write to the team and they switch your organization over. You can’t do it with a card in the dashboard yet.",
  },
  {
    ask: "Is agent access included?",
    answer:
      "It’s switched on per organization for now, on request. The same goes for the MCP server and the chat with agents. Ask when you write to the team.",
  },
  {
    ask: "What do I get if I self-host?",
    answer:
      "The open source version is free, for one organization. It has change requests, history and going back. Single sign-on, rotation, integrations, temporary passwords and log forwarding need an Enterprise license.",
  },
  {
    ask: "What if more than 30 people need it?",
    answer:
      "Then Enterprise fits. It has no limit on people, projects or organizations, and you agree the price with the team.",
  },
];
