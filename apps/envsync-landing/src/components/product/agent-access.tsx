import {
  Choices,
  DashboardSection,
  Duo,
  type Fact,
  type Step,
  Steps,
} from "@/components/article-parts";
import { CopyRow } from "@/components/ui/copy-row";
import { Haze } from "@/components/drawings/haze";
import { H2, Section } from "@/components/page";
import { HandoverDemo } from "@/components/product/handover-demo";
import { RuleDemo } from "@/components/product/rule-demo";

const WAYS: Step[] = [
  {
    title: "Added to a call",
    text: "A small broker runs on your machine, between the agent and the internet. When a call goes to a host and path you’ve allowed, EnvSync adds the key as a header or in the address. The agent wrote the call, but it never held the key.",
  },
  {
    title: "Swapped in for a command",
    text: "The agent asks for a secret by name and gets a reference, which is only an id. It passes the id on, and EnvSync puts the real value into that one command. If the command prints it, the output comes back with stars.",
  },
  {
    title: "Signed in as you",
    text: "Some work needs your own account, like opening a pull request. You sign in at the provider yourself, once. EnvSync keeps the token locked and adds it when a rule allows, so it’s never in your agent’s hands.",
  },
];

const NO_ACCESS = [
  "Every agent gets an identity of its own, with its own name in the log. It can’t reach anything until you write a rule, and a rule says exactly one thing: this action, in this folder, in this environment.",
  "Reading a secret and running with it are two different rights. Most jobs only need the second, so the value is there when the command starts and the agent has no way to ask for it.",
];

const LIMITS: Fact[] = [
  {
    title: "Minutes, not months",
    text: "A broker session lasts 15 minutes and renews while you work. An agent’s token lasts 15 minutes unless you say otherwise, and an hour at most.",
  },
  {
    title: "Tied to one machine",
    text: "Each request is signed with a key that stays on the machine. A token copied somewhere else is refused.",
  },
  {
    title: "A person for the big ones",
    text: "An agent that asks for a secret from a protected environment always waits for someone to say yes. There’s no setting that skips it.",
  },
  {
    title: "Asks you to prove it’s you",
    text: "For the keys that matter most, you can require a fresh sign-in before a session opens.",
  },
  {
    title: "Stops at once",
    text: "Revoke an identity and its next request is refused, whatever time was left on its token.",
  },
  {
    title: "Every use written down",
    text: "Allowed or refused, each request is logged with who asked, for what and why. The lines are linked, so an edited one shows.",
  },
];

const CAN = [
  "Create a project and its environments",
  "See the names of your secrets and variables",
  "Add an empty secret for you to fill",
  "Ask for a change, and follow what happened to it",
  "Read the activity log, and check what it’s allowed to do",
];
const CANNOT = [
  "Read a secret’s value",
  "Send one. EnvSync refuses a value that arrives this way",
  "Delete something before a person confirms it’s them",
];

export function AgentAccess() {
  return (
    <>
      <Section
        panel
        aria-label="How a secret is handed over"
        className="case-stage p-8 relative overflow-hidden bg-haze-ground! max-md:p-3 mt-[clamp(40px,5.6vh,64px)]"
      >
        <Haze look="stage" />
        <HandoverDemo />
      </Section>
      <Steps
        title="Three ways to share a secret without showing it"
        steps={WAYS}
        code="envsync broker --access payments --proxy localhost:13337 run -- claude"
      />
      <Duo title="It starts with no access at all" text={NO_ACCESS}>
        <RuleDemo />
      </Duo>
      <Choices title="What keeps access small" items={LIMITS} />
      <Section className="max-md:px-2">
        <H2>Your agent can set itself up</H2>
        <p className="max-w-180 mx-0 mt-3 mb-5 text-muted text-[18px]">
          Add EnvSync’s MCP server by its address. The first time, you sign in through the browser
          and choose what the agent may do. There’s no token to paste.
        </p>
        <CopyRow panel text="https://mcp.envsync.cloud/mcp" />
        <div className="gap-y-0 gap-x-12 mt-8 grid-cols-[1.15fr_1fr] grid max-md:grid-cols-1">
          <div>
            <h3 className="text-[19px]">What it can do</h3>
            <ul className="mt-3">
              {CAN.map((item) => (
                <li
                  key={item}
                  className="py-3 pr-0 pl-[calc(12px_+_16px)] border-t border-t-line text-[17px] relative before:content-[''] before:border-2 before:border-accent before:rounded-full before:w-2.5 before:h-2.5 before:absolute before:top-5 before:left-0.5"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="max-md:mt-6">
            <h3 className="text-[19px]">What it can’t</h3>
            <ul className="mt-3">
              {CANNOT.map((item) => (
                <li
                  key={item}
                  className="py-3 pr-0 pl-[calc(12px_+_16px)] border-t border-t-line text-[17px] relative before:content-[''] before:border-2 before:rounded-full before:w-2.5 before:h-2.5 before:absolute before:top-5 before:left-0.5 before:top-6! before:h-0.5! before:border-0! before:bg-danger"
                >
                  {item}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>
      <DashboardSection
        start="agents"
        title="See every agent, and what it did"
        text="Start with the groups, then open Requests to answer an agent, or Agent activity to see what was refused."
      />
    </>
  );
}
