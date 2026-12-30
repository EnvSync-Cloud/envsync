import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type ReactNode, Suspense, useState } from "react";

import { AddAgent, type Allowing, AllowPlace } from "@/components/agents/agent-forms";
import { AgentList } from "@/components/agents/agent-list";
import { AgentPanel } from "@/components/agents/agent-panel";
import { CreateGroup, GroupList } from "@/components/agents/group-list";
import { GroupPage } from "@/components/agents/group-page";
import { ReferencePanel } from "@/components/agents/references";
import { Requests } from "@/components/agents/requests";
import { runningWith } from "@/components/agents/setup";
import { UseList, UsePanel } from "@/components/agents/use-list";
import { VaultOff } from "@/components/agents/vault-off";
import { Button } from "@/components/ui/button";
import { OnceDialog, useAsk } from "@/components/ui/dialog";
import { Page, Search } from "@/components/ui/page";
import { Pick, Segments } from "@/components/ui/pick";
import { toast } from "@/components/ui/toast";
import { WaitingTabs } from "@/components/ui/waiting-tools";
import {
  addRule,
  type Agent,
  type AgentsPage,
  loadAgents,
  removeRule,
  renewAgentToken,
  revokeAgent,
  type Rule,
} from "@/data/agents.functions";
import { type Colleague, loadPeople } from "@/data/projects.functions";
import { loadReferences, type Reference } from "@/data/token-vault.functions";
import { accessOf } from "@/lib/access";
import { useHotkey } from "@/lib/hotkeys";
import { createSearch, texts, useCreateDialog } from "@/lib/search";
import { useAccess, useAct } from "@/lib/use-shell";

const TABS = ["groups", "requests", "agents", "activity"] as const;
type Tab = (typeof TABS)[number];
type AgentSearch = { tab?: Tab; group?: string; open?: string; create?: boolean };
const readTexts = texts("group", "open");

export const Route = createFileRoute("/_app/agents")({
  staticData: { title: "Agent Access", waiting: Waiting },
  validateSearch: (search: Record<string, unknown>): AgentSearch => {
    const tab = TABS.find((one) => one === search.tab);
    return { ...readTexts(search), ...createSearch(search), ...(tab && { tab }) };
  },
  loaderDeps: ({ search }) => ({ requests: search.tab === "requests" }),
  loader: async ({ parentMatchPromise, deps }) => {
    const can = accessOf((await parentMatchPromise).loaderData!);
    if (!can.admin || !can.has("agentic_vault")) return null;
    const page = await loadAgents();
    // One call for each environment, so the rest of the page doesn't wait for it.
    const references = deps.requests && page.vault.on ? loadReferences() : Promise.resolve([]);
    return { page, references, people: loadPeople() };
  },
  component: AgentAccess,
});

const NOTES: Record<Tab, string> = {
  requests:
    "Agents ask here before they start, and when they need a secret. They can use what you give them, but never read it.",
  groups: "A group is what one kind of agent may reach. Start an agent with it, and it reaches nothing else.",
  agents: "Agents and build machines that sign in by themselves, with a token of their own.",
  activity: "Every key an agent asked for, and the answer it got.",
};

const TAB_NAMES: { value: Tab; label: string }[] = [
  { value: "groups", label: "Groups" },
  { value: "requests", label: "Requests" },
  { value: "agents", label: "Agents" },
  { value: "activity", label: "Agent activity" },
];

function AgentAccess() {
  const data = Route.useLoaderData();
  const can = useAccess();
  if (data) return <Loaded {...data} />;
  return (
    <Page
      title="Agent Access"
      allowed={false}
      needs={can.admin ? "Agent Access isn't part of your plan." : "Agent Access is for Org Admins."}
    />
  );
}

type Data = { page: AgentsPage; references: Promise<Reference[]>; people: Promise<Colleague[]> };

function Loaded({ page, references, people }: Data) {
  const { tab = "groups", group: groupName, open } = Route.useSearch();
  const { vault, groups, agents, running, asks, uses, names } = page;
  const navigate = useNavigate();
  const act = useAct();
  const [ask, question] = useAsk();
  const makes = vault.on && (tab === "groups" || tab === "agents");
  const [creating, setCreating] = useCreateDialog(makes);
  const [allowing, setAllowing] = useState<Allowing | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState("all");

  const show = (search: AgentSearch) => void navigate({ to: "/agents", search });
  const openRow = (id?: string) => show({ tab, open: id });
  const close = () => openRow();
  useHotkey("c", () => setCreating(true), { when: () => makes && !groupName });

  if (!vault.on) {
    return (
      <Page
        title="Agent Access"
        note={NOTES[tab]}
        tools={<Segments label="Show" value={tab} onPick={() => {}} options={TAB_NAMES} disabled />}
      >
        <VaultOff switchable={vault.switchable} />
      </Page>
    );
  }

  const group = groups.find((one) => one.name === groupName);
  if (group) {
    return <GroupPage key={group.id} group={group} running={runningWith(running, group)} onBack={() => show({})} />;
  }

  const found = uses.filter(
    (use) =>
      (answer === "all" || use.allowed === (answer === "yes")) &&
      `${use.key} ${names[use.agent] ?? ""}`.toLowerCase().includes(text.trim().toLowerCase()),
  );

  const takeAway = async ({ id, agent, ...rule }: Rule) => {
    if ((await act(() => removeRule({ data: { agent, id } }))) === false) return;
    toast.success("Taken away", {
      description: `${names[agent]} can't use it any more.`,
      action: { label: "Undo", run: () => void act(() => addRule({ data: { agent, ...rule } })) },
    });
  };
  const renewToken = ({ id, name }: Agent) =>
    ask({
      title: `Give ${name} a new token?`,
      body: "The old token stops working right away. You will see the new one once.",
      action: "Make new token",
      calm: true,
      run: async () => {
        const made = await act(() => renewAgentToken({ data: id }));
        if (made === false) return false;
        setToken(made);
      },
    });
  const revoke = ({ id, name }: Agent) =>
    ask({
      title: `Revoke ${name}?`,
      body: "Its token stops working right away. Its history stays.",
      action: "Revoke",
      run: async () => (await act(() => revokeAgent({ data: id }), { done: `${name} revoked` })) !== false,
    });

  const agent = tab === "agents" && agents.find((one) => one.id === open);
  const use = tab === "activity" && uses.find((one) => one.id === open);
  const waiting = running.filter((one) => one.waiting).length + asks.filter((one) => !one.given).length;

  let side = null;
  if (agent) {
    side = (
      <AgentPanel
        key={agent.id}
        agent={agent}
        uses={uses.filter((one) => one.agent === agent.id)}
        people={people}
        onClose={close}
        onAllow={() => setAllowing({ agent: agent.id })}
        onTakeAway={takeAway}
        onNewToken={() => renewToken(agent)}
        onRevoke={() => revoke(agent)}
      />
    );
  } else if (use) {
    side = <UsePanel use={use} agents={agents} names={names} onAllow={setAllowing} onClose={close} />;
  } else if (tab === "requests" && open) {
    side = (
      <Suspense fallback={null}>
        <ReferencePanel references={references} open={open} onClose={close} />
      </Suspense>
    );
  }

  return (
    <Page
      title="Agent Access"
      note={NOTES[tab]}
      side={side}
      actions={
        makes && (
          <Button look="main" icon="Plus" keys="c" onClick={() => setCreating(true)}>
            {tab === "groups" ? "Create Access Group" : "Add agent"}
          </Button>
        )
      }
      tools={
        <>
          <Segments
            label="Show"
            value={tab}
            onPick={(next) => show({ tab: next === "groups" ? undefined : next })}
            options={[
              { value: "groups", label: "Groups", count: groups.length },
              { value: "requests", label: "Requests", count: waiting },
              { value: "agents", label: "Agents", count: agents.length },
              { value: "activity", label: "Agent activity" },
            ]}
          />
          {tab === "activity" && uses.length > 0 && (
            <>
              <Search value={text} onChange={setText} label="Search keys and agents" />
              <Pick
                label="Answer"
                value={answer}
                onPick={setAnswer}
                options={[
                  { value: "all", label: "Every answer" },
                  { value: "yes", label: "Allowed" },
                  { value: "no", label: "Refused" },
                ]}
              />
            </>
          )}
        </>
      }
    >
      {tab === "groups" && (
        <GroupList
          groups={groups}
          running={running}
          onOpen={(name) => show({ group: name })}
          onAdd={() => setCreating(true)}
        />
      )}
      {tab === "requests" && <Requests page={page} references={references} open={open} onOpen={openRow} />}
      {tab === "agents" && (
        <AgentList
          agents={agents}
          lastUsed={new Map(uses.toReversed().map((one) => [one.agent, one.at]))}
          open={open}
          onOpen={openRow}
          onAdd={() => setCreating(true)}
        />
      )}
      {tab === "activity" && (
        <UseList
          uses={found}
          filtered={uses.length > 0}
          onClear={() => {
            setText("");
            setAnswer("all");
          }}
          agents={agents}
          names={names}
          open={open}
          onOpen={openRow}
          onAllow={setAllowing}
        />
      )}
      <CreateGroup
        open={creating && tab !== "agents"}
        onClose={() => setCreating(false)}
        groups={groups}
        onMade={(name) => show({ group: name })}
      />
      <AddAgent
        open={creating && tab === "agents"}
        onClose={() => setCreating(false)}
        agents={agents}
        onMade={(made) => {
          openRow(made.id);
          setToken(made.token);
        }}
      />
      <AllowPlace asked={allowing} onClose={() => setAllowing(null)} agents={agents} />
      <OnceDialog
        title="Copy the token now"
        note="The agent signs in with it. You won't be able to see it again."
        label="Agent token"
        value={token}
        onClose={() => setToken(null)}
      />
      {question}
    </Page>
  );
}

function Waiting(): ReactNode {
  const tab = Route.useSearch().tab ?? "groups";
  return (
    <>
      <p className="page-note">{NOTES[tab]}</p>
      <WaitingTabs value={tab} options={TAB_NAMES} />
    </>
  );
}
