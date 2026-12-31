import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { ConnectProvider } from "@/components/ai-providers/connect-provider";
import { EditPolicy } from "@/components/ai-providers/edit-policy";
import { PolicyList, PolicyPanel } from "@/components/ai-providers/policies";
import { PrivateServers } from "@/components/ai-providers/private-servers";
import { ProviderList } from "@/components/ai-providers/provider-list";
import { ProviderPanel } from "@/components/ai-providers/provider-panel";
import { Traffic } from "@/components/ai-providers/traffic";
import { Usage } from "@/components/ai-providers/usage";
import type { GroupBy } from "@/components/ai-providers/usage-groups";
import { UseInCode } from "@/components/ai-providers/use-in-code";
import { Button } from "@/components/ui/button";
import { FormDialog, useAsk } from "@/components/ui/dialog";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { Pick, Segments } from "@/components/ui/pick";
import { Empty } from "@/components/ui/states";
import { WaitingTabs } from "@/components/ui/waiting-tools";
import {
  deleteProvider,
  loadProviders,
  makeDefault,
  type Policy,
  type Provider,
  type ProvidersPage,
  removeHost,
} from "@/data/ai-providers.functions";
import { accessOf } from "@/lib/access";
import { createSearch, texts, useCreateDialog } from "@/lib/search";
import { useLast } from "@/lib/use-last";
import { useAccess, useAct } from "@/lib/use-shell";

const TABS = ["providers", "policies", "usage"] as const;
type Tab = (typeof TABS)[number];
type ProviderSearch = { tab?: Tab; open?: string; create?: boolean };
const readTexts = texts("open");

export const Route = createFileRoute("/_app/ai-providers")({
  staticData: { title: "AI Providers", waiting: Waiting },
  validateSearch: (search: Record<string, unknown>): ProviderSearch => {
    const tab = TABS.find((one) => one === search.tab);
    return { ...readTexts(search), ...createSearch(search), ...(tab && { tab }) };
  },
  loader: async ({ parentMatchPromise }) => {
    const shell = (await parentMatchPromise).loaderData!;
    const can = accessOf(shell);
    const allowed = (can.admin || shell.role.name === "Manager") && can.has("agent_chat");
    if (!allowed) return null;
    return loadProviders({ data: { manage: can.admin, agents: can.admin && can.has("agentic_vault") } });
  },
  component: AiProviders,
});

const NOTES: Record<Tab, string | undefined> = {
  providers: "Each key stays here. People and agents use the models without ever seeing it.",
  policies: "A policy limits calls from code and agents. Without one, only the provider's daily limit counts.",
  usage: undefined,
};

function AiProviders() {
  const page = Route.useLoaderData();
  const can = useAccess();
  if (page) return <Loaded page={page} />;
  const planned = can.has("agent_chat");
  return (
    <Page
      title="AI Providers"
      allowed={false}
      needs={planned ? "AI Providers are for Org Admins and Managers." : "AI Providers aren't part of your plan."}
    />
  );
}

function Loaded({ page }: { page: ProvidersPage }) {
  const { tab = "providers", open } = Route.useSearch();
  const { providers, policies, calls, hosts } = page;
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const [ask, question] = useAsk();
  const [connecting, setConnecting] = useCreateDialog(can.admin);
  const [editing, setEditing] = useState<Provider | null>(null);
  const [policy, setPolicy] = useState<Policy | "new" | null>(null);
  const [dialog, setDialog] = useState<"path" | "hosts" | null>(null);
  const [inCode, setInCode] = useState<string | null>(null);
  const [by, setBy] = useState<GroupBy>("model");
  const [length, setLength] = useState("14");
  // Keeps the words in place while the dialog fades out.
  const lastPolicy = useLast(policy);

  const show = (search: ProviderSearch) => void navigate({ to: "/ai-providers", search });
  const openRow = (id?: string) => show({ tab, open: id });
  const add = () => {
    setEditing(null);
    setConnecting(true);
  };
  const edit = (provider: Provider) => {
    setEditing(provider);
    setConnecting(true);
  };
  const remove = ({ id, name }: Provider) =>
    ask({
      title: `Delete ${name}?`,
      body: "Agents and threads that use it can't reach its models any more. Threads and what was counted stay.",
      action: "Delete provider",
      run: async () => (await act(() => deleteProvider({ data: id }), { done: `${name} deleted` })) !== false,
    });
  const dropHost = (host: string) => {
    setDialog(null);
    ask({
      title: `Remove ${host}?`,
      body: "EnvSync stops sending anything there, so a provider that uses it will fail.",
      action: "Remove",
      run: async () => (await act(() => removeHost({ data: host }), { done: `${host} removed` })) !== false,
    });
  };

  const main = providers.find(({ isDefault }) => isDefault) ?? providers[0];
  const provider = tab === "providers" && providers.find(({ id }) => id === open);
  const opened = tab === "policies" && policies.find(({ id }) => id === open);
  let side = null;
  if (provider) {
    side = (
      <ProviderPanel
        provider={provider}
        canEdit={can.admin}
        onClose={() => openRow()}
        onEdit={() => edit(provider)}
        onDefault={() =>
          act(() => makeDefault({ data: provider.id }), { done: `${provider.name} is the default now` })
        }
        onDelete={() => remove(provider)}
        onCode={() => setInCode(provider.id)}
      />
    );
  } else if (opened) {
    side = (
      <PolicyPanel
        policy={opened}
        page={page}
        canEdit={can.admin}
        ask={ask}
        onClose={() => openRow()}
        onEdit={() => setPolicy(opened)}
      />
    );
  }

  return (
    <Page
      title="AI Providers"
      side={side}
      note={main && NOTES[tab]}
      actions={
        main && (
          <>
            <Button icon="CLI" onClick={() => setInCode(main.id)}>
              Use in code
            </Button>
            {can.admin && tab !== "usage" && (
              <Button look="main" icon="Plus" onClick={tab === "providers" ? add : () => setPolicy("new")}>
                {tab === "providers" ? "Connect provider" : "Add policy"}
              </Button>
            )}
            <Menu
              label="More for AI Providers"
              acts={[
                { label: "How a call travels", icon: "Sync", run: () => setDialog("path") },
                can.admin && { label: "Allowed private servers", icon: "Self-host", run: () => setDialog("hosts") },
              ]}
            />
          </>
        )
      }
      tools={
        main && (
          <>
            <Segments
              label="Show"
              value={tab}
              onPick={(next) => show({ tab: next === "providers" ? undefined : next })}
              options={[
                { value: "providers", label: "Providers", count: providers.length },
                { value: "policies", label: "Policies", count: policies.length },
                { value: "usage", label: "Usage" },
              ]}
            />
            {tab === "usage" && calls.length > 0 && (
              <>
                <Pick
                  label="Group by"
                  value={by}
                  onPick={setBy}
                  options={[
                    { value: "model", label: "By model" },
                    { value: "day", label: "By day" },
                    { value: "who", label: "By caller" },
                    { value: "project", label: "By project" },
                  ]}
                />
                <Pick
                  label="Days"
                  value={length}
                  onPick={setLength}
                  options={[
                    { value: "7", label: "Last 7 days" },
                    { value: "14", label: "Last 14 days" },
                  ]}
                />
              </>
            )}
          </>
        )
      }
    >
      {!main && (
        <Empty
          sketch="cards"
          title="No AI providers yet"
          action={
            can.admin && (
              <Button look="main" icon="Plus" onClick={add}>
                Connect provider
              </Button>
            )
          }
        >
          {can.admin
            ? "Put your model key here once. Threads and agents call the models through EnvSync, so none of them ever holds the key."
            : "Ask an Org Admin to connect one."}
        </Empty>
      )}
      {main && tab === "providers" && <ProviderList providers={providers} open={open} onOpen={openRow} />}
      {main && tab === "policies" && (
        <PolicyList page={page} open={open} onOpen={openRow} onAdd={can.admin ? () => setPolicy("new") : undefined} />
      )}
      {main && tab === "usage" && <Usage page={page} by={by} length={Number(length)} />}
      <ConnectProvider
        open={connecting}
        now={editing}
        page={page}
        onClose={() => setConnecting(false)}
        onMade={(id) => show({ open: id })}
      />
      <EditPolicy
        open={policy !== null}
        now={lastPolicy === "new" ? null : lastPolicy}
        page={page}
        onClose={() => setPolicy(null)}
      />
      <FormDialog
        open={dialog === "path"}
        onClose={() => setDialog(null)}
        wide
        title="How a call travels"
        note="Press one to see only its way through."
      >
        <Traffic page={page} />
      </FormDialog>
      <PrivateServers
        open={dialog === "hosts"}
        hosts={hosts}
        onRemove={can.admin ? dropHost : undefined}
        onClose={() => setDialog(null)}
      />
      <UseInCode
        provider={providers.find(({ id }) => id === inCode) ?? null}
        providers={providers}
        onPick={setInCode}
        onClose={() => setInCode(null)}
      />
      {question}
    </Page>
  );
}

function Waiting(): ReactNode {
  const tab = Route.useSearch().tab ?? "providers";
  return (
    <>
      {NOTES[tab] && <p className="page-note">{NOTES[tab]}</p>}
      <WaitingTabs
        value={tab}
        options={[
          { value: "providers", label: "Providers" },
          { value: "policies", label: "Policies" },
          { value: "usage", label: "Usage" },
        ]}
      />
    </>
  );
}
