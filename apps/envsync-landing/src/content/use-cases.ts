import type { DashboardView } from "@/components/dashboard/views";

export interface Titled {
  title: string;
  text: string;
}

interface UseCase {
  name: string;
  group: "Build" | "Connect" | "Control";
  short: string;
  title: string;
  lead: string;
  proof: { figure: string; text: string; source: string };
  problem: { title: string; text: string[] };
  steps: (Titled & { code?: string })[];
  choices: Titled[];
  screen: Titled & { start: DashboardView };
  know: Titled[];
  next: [UseCaseId, UseCaseId];
}

export const USE_CASE_IDS = [
  "coding-agents",
  "background-agents",
  "database-access",
  "model-spend",
  "production-changes",
  "leaked-key",
] as const;

export type UseCaseId = (typeof USE_CASE_IDS)[number];

export const isUseCaseId = (id: string): id is UseCaseId =>
  (USE_CASE_IDS as readonly string[]).includes(id);

export const USE_CASES: Record<UseCaseId, UseCase> = {
  "coding-agents": {
    name: "Coding agents",
    group: "Build",
    short: "Let them call APIs without reading your keys",
    title: "Let a coding agent use your keys without reading them.",
    lead: "Claude Code, Cursor and Codex can open every file in a project. With EnvSync, those files hold the names of your keys and none of their values.",
    proof: {
      figure: "24,008",
      text: "different secrets were sitting in public MCP setup files. 2,117 of them still worked.",
      source: "GitGuardian, State of Secrets Sprawl 2026",
    },
    problem: {
      title: "The key is in the setup file",
      text: [
        "Agent tools start from a file, and that file often carries a key. It gets committed, copied to the next project, and read by the next agent.",
        "In 2025, 3.2% of commits made with a coding agent leaked a secret. The usual rate was 1.5%.",
      ],
    },
    steps: [
      {
        title: "Keep the names, not the values",
        text: "A small file says which app and environment the project uses. It’s safe to commit, because there’s nothing secret in it.",
      },
      {
        title: "Start your agent through the broker",
        text: "It runs on your machine and opens a session of 15 minutes, which renews while you work.",
        code: "envsync broker --access payments --proxy localhost:13337 run -- claude",
      },
      {
        title: "The key joins the call on its way out",
        text: "It’s added only when the host and path match a rule. Your agent sees the answer, not the key.",
      },
    ],
    choices: [
      {
        title: "Where each key may go",
        text: "Rules name a host and a path. A call to anywhere else leaves without a key.",
      },
      {
        title: "What an agent may ask for",
        text: "Over MCP it can set up projects and request changes. EnvSync refuses a secret value sent that way, and never sends one back.",
      },
      {
        title: "Who can open a session",
        text: "Only someone with a manager role or higher. You can also ask them to confirm it’s them.",
      },
      {
        title: "What you see afterwards",
        text: "Each time a key is used, the log says who, where and when.",
      },
    ],
    screen: {
      start: "agents",
      title: "Your agents, in one list",
      text: "See which are on, what each may read, and shut one out.",
    },
    know: [
      {
        title: "Agent access is on request",
        text: "It’s switched on per organization for now.",
      },
      {
        title: "The proxy matters",
        text: "Without --proxy, the broker puts the values in the agent’s environment, where it can read them.",
      },
      {
        title: "Keys on your machine",
        text: "On a Mac they stay in the keychain, and elsewhere in memory. They go when the session closes.",
      },
    ],
    next: ["production-changes", "leaked-key"],
  },
  "background-agents": {
    name: "CI and background agents",
    group: "Build",
    short: "A short login of its own for every job",
    title: "Give each job its own sign-in, and let it run out.",
    lead: "A build or an overnight agent signs in as itself, reads only the folders you allow, and holds a token that lasts minutes.",
    proof: {
      figure: "59%",
      text: "of the 6,943 machines hit by one npm worm in 2025 were CI runners.",
      source: "GitGuardian, State of Secrets Sprawl 2026",
    },
    problem: {
      title: "Your build machine holds everything",
      text: [
        "It has the deploy key, the registry login and often production. When something slips in through a dependency, it can read them all at once.",
        "And a key saved in CI settings has no end date, so it works for whoever copied it, long after the build is over.",
      ],
    },
    steps: [
      {
        title: "Say who may sign in",
        text: "Name the exact repository and branch in GitHub Actions or GitLab CI, a Kubernetes account, or an agent on a machine of yours.",
      },
      {
        title: "Say what it may read",
        text: "Rules go by project, environment and folder. Whatever you haven’t allowed is refused.",
      },
      {
        title: "Let the token run out",
        text: "An agent’s token lasts 15 minutes unless you choose otherwise, and never more than an hour.",
      },
    ],
    choices: [
      {
        title: "Read it, or only run with it",
        text: "Some jobs need to see a value. Most only need it in place when their command starts.",
      },
      {
        title: "How long it lasts",
        text: "Anything from 1 to 60 minutes for an agent.",
      },
      {
        title: "Which machine",
        text: "An agent’s sign-in is tied to the machine it was made on, so a copied token isn’t enough.",
      },
      {
        title: "When it stops",
        text: "Revoke an identity and its next request is refused.",
      },
    ],
    screen: {
      start: "workloads",
      title: "Build servers that sign in by themselves",
      text: "Each source names exactly who gets in, and what they act as.",
    },
    know: [
      {
        title: "Keyless sign-in for CI",
        text: "It’s on the Plus+ and Enterprise plans. A CI job acts with one machine role.",
      },
      {
        title: "Agent identities",
        text: "These can be held to single folders. They’re switched on per organization for now.",
      },
      {
        title: "If you still need a token",
        text: "A service token can be limited to one app, environment and path, and lasts 90 days by default.",
      },
    ],
    next: ["leaked-key", "database-access"],
  },
  "database-access": {
    name: "Database access",
    group: "Connect",
    short: "A login that’s made for one job, then removed",
    title: "Give an agent its own database login, for an hour at most.",
    lead: "EnvSync makes a new database user for each request and removes it when the time is up. The main password never gets passed around.",
    proof: {
      figure: "9 seconds",
      text: "is how long a coding agent needed to delete a startup’s production database, with a token it found in an unrelated file.",
      source: "Security Magazine, May 2026",
    },
    problem: {
      title: "It didn’t need that access. It was just there.",
      text: [
        "Most teams share one database login, because making a new one by hand takes too long. So the report writer gets the same rights as the migration.",
        "A login with read-only rights, made for one job, leaves much less to go wrong.",
      ],
    },
    steps: [
      {
        title: "Connect the database once",
        text: "You write what a new user may do, such as read three tables. EnvSync runs exactly that.",
      },
      {
        title: "The agent asks for a login",
        text: "It gets a name and password nobody else has, for 15 minutes unless it asks for longer.",
      },
      {
        title: "The user is removed",
        text: "When the time is up, EnvSync drops the user from the database. Nobody has to remember.",
      },
    ],
    choices: [
      {
        title: "What the login can do",
        text: "The rights are yours to write, in plain SQL.",
      },
      {
        title: "Who may ask",
        text: "Nobody can, until a rule allows it.",
      },
      {
        title: "How long, at most",
        text: "Set your own ceiling below the hour. A longer request is refused, not shortened.",
      },
      {
        title: "When to end it early",
        text: "One press removes the user before its time.",
      },
    ],
    screen: {
      start: "storefront-dynamic",
      title: "Every login that’s open right now",
      text: "See who has one and how long is left, and end any of them.",
    },
    know: [
      {
        title: "PostgreSQL and MySQL",
        text: "These are the two databases it works with today.",
      },
      {
        title: "Enterprise plan",
        text: "Temporary passwords are part of Enterprise.",
      },
      {
        title: "Your database’s address",
        text: "EnvSync only connects to addresses you’ve allowed.",
      },
    ],
    next: ["background-agents", "production-changes"],
  },
  "model-spend": {
    name: "Model keys and spend",
    group: "Connect",
    short: "A daily limit your product can’t go past",
    title: "Put a daily limit on what your product spends on models.",
    lead: "Your product calls EnvSync, and EnvSync calls the model. The provider’s key stays locked away, and the calls stop when the day’s money is spent.",
    proof: {
      figure: "$82,314",
      text: "went in 48 hours after one model key was stolen. That account usually paid about $180 a month.",
      source: "Tom’s Hardware, March 2026",
    },
    problem: {
      title: "A model key is a way to spend your money",
      text: [
        "Whoever has it can run up a bill, and so can your own code. One retry loop on a Friday night is enough.",
        "The provider’s dashboard shows you the total. It doesn’t say which project, person or agent it came from.",
      ],
    },
    steps: [
      {
        title: "Hand over the provider’s key",
        text: "Paste it once. miniKMS locks it, and EnvSync never shows it again.",
      },
      {
        title: "Choose the models and a daily limit",
        text: "The limit isn’t optional. Without one, the gateway doesn’t answer.",
      },
      {
        title: "Point your product at EnvSync",
        text: "Each call is checked against the limit first, then counted with its cost.",
      },
    ],
    choices: [
      {
        title: "Which models",
        text: "Only the ones you list can be called.",
      },
      {
        title: "Which project",
        text: "Keep a gateway to one project, so its costs stay apart.",
      },
      {
        title: "How to split the bill",
        text: "By model, person or agent, project, and day.",
      },
      {
        title: "What isn’t kept",
        text: "Prompts and answers stay off unless an organization policy turns capture on. Then a redacted copy is kept for prompt_capture_retention_days.",
      },
    ],
    screen: {
      start: "gateway",
      title: "What each model costs you",
      text: "Open Usage to split the spending by model, agent or project.",
    },
    know: [
      {
        title: "For your product’s backend",
        text: "The gateway streams when a call sets stream: true. For a coding agent on your machine, run envsync model up.",
      },
      {
        title: "The last call can go over",
        text: "The limit is checked before a call starts, so the final one may end slightly past it.",
      },
      {
        title: "Providers",
        text: "OpenAI, Anthropic, Google, Mistral and Cohere, or your own https address.",
      },
    ],
    next: ["leaked-key", "coding-agents"],
  },
  "production-changes": {
    name: "Production changes",
    group: "Control",
    short: "Agents ask, a person approves",
    title: "Let an agent propose the change, and a person approve it.",
    lead: "In a protected environment, nothing changes without a request. You see what would be different, you decide, and you can go back.",
    proof: {
      figure: "74%",
      text: "of people surveyed said their agents often get more access than the job needs.",
      source: "Cloud Security Alliance survey of 228 people, March 2026",
    },
    problem: {
      title: "An agent is fast in both directions",
      text: [
        "It can tidy up a hundred settings before you’ve read the first one. Most will be right.",
        "The one that isn’t takes your checkout down, and then you need to know what it was a minute ago.",
      ],
    },
    steps: [
      {
        title: "Protect the environment",
        text: "From then on, production only changes through a request, whoever is asking.",
      },
      {
        title: "The agent makes its case",
        text: "It asks to remove a key, say. You see the names, what’s added, changed or gone, and who asked.",
      },
      {
        title: "You approve, or you don’t",
        text: "Your name stays on the decision. If it turns out wrong, go back to any earlier version.",
      },
    ],
    choices: [
      {
        title: "What’s protected",
        text: "Turn it on for production and leave development free.",
      },
      {
        title: "Who can approve",
        text: "Whoever asked can’t approve their own request, unless they’re an admin.",
      },
      {
        title: "One key or all of them",
        text: "Take back a single change, or return the whole environment to an earlier moment.",
      },
      {
        title: "When to double-check",
        text: "Before an agent or MCP delete, and before a vault change, a person has to confirm it’s them.",
      },
    ],
    screen: {
      start: "storefront-approvals",
      title: "The requests waiting for you",
      text: "Open one to compare before and after, then approve or reject it.",
    },
    know: [
      {
        title: "Plus+ and Enterprise",
        text: "Change requests and history are on both.",
      },
      {
        title: "Also when you self-host",
        text: "The open source version has them too, for one organization.",
      },
      {
        title: "Going back is a change as well",
        text: "In a protected environment, it needs a request like any other.",
      },
    ],
    next: ["coding-agents", "database-access"],
  },
  "leaked-key": {
    name: "When a key leaks",
    group: "Control",
    short: "See who used it, and replace it calmly",
    title: "When a key leaks, see who used it and replace it.",
    lead: "Find every use in the log, shut out the agent that had it, and bring in a new key while the old one still works for a short while.",
    proof: {
      figure: "Over 64%",
      text: "of leaked secrets that worked in 2022 still worked in January 2026.",
      source: "GitGuardian, State of Secrets Sprawl 2026",
    },
    problem: {
      title: "Finding the leak is the easy part",
      text: [
        "Replacing the key is what gets put off. Nobody is sure who uses it, or what stops working when it changes.",
        "So the old one stays, and it goes on working for whoever has it.",
      ],
    },
    steps: [
      {
        title: "See who used it",
        text: "The log lists each use by person and agent. The lines are linked, so an edited one shows.",
      },
      {
        title: "Shut the agent out",
        text: "It takes effect at once. The agent’s next request is refused.",
      },
      {
        title: "Replace the key, with an overlap",
        text: "The new one starts now. The old one keeps working for as long as you say, so nothing breaks in between.",
      },
    ],
    choices: [
      {
        title: "How long both keys work",
        text: "An hour is often enough. Set it to fit your slowest deploy.",
      },
      {
        title: "How often keys change",
        text: "Put rotation on a schedule, so the next leak is already out of date.",
      },
      {
        title: "Who else gets the log",
        text: "Send a copy to Datadog, Splunk, Sumo Logic, Logstash, Fluentd or OpenTelemetry.",
      },
      {
        title: "How far back you can look",
        text: "14 days on Developer, 60 on Plus+, and as long as you agree on Enterprise.",
      },
    ],
    screen: {
      start: "storefront-rotation",
      title: "Keys that change by themselves",
      text: "Each shows its schedule, and how long the old value stays good.",
    },
    know: [
      {
        title: "What rotates by itself",
        text: "PostgreSQL, MySQL and MongoDB passwords, and AWS access keys. Change any other key by hand.",
      },
      {
        title: "Plus+ and Enterprise",
        text: "Rotation is on both. Sending the log elsewhere is on Enterprise.",
      },
      {
        title: "Calls EnvSync didn’t carry",
        text: "If someone copied the key, check the provider’s own log for what they did with it.",
      },
    ],
    next: ["background-agents", "model-spend"],
  },
};
