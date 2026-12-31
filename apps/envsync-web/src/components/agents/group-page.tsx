import { useState } from "react";

import { usePlaceOptions } from "@/components/brand/place-name";
import { ServiceMark } from "@/components/brand/service-mark";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/check";
import { FormDialog, useAsk } from "@/components/ui/dialog";
import { Field } from "@/components/ui/fields";
import { Icon } from "@/components/ui/icon";
import { Badge } from "@/components/ui/marks";
import { Menu } from "@/components/ui/menu";
import { Page } from "@/components/ui/page";
import { Pick, Segments } from "@/components/ui/pick";
import { Column, Section } from "@/components/ui/states";
import { changeGroup, type Connector, deleteGroup, type Group, type Running } from "@/data/agents.functions";
import { authorizeConnector, removeConnector } from "@/data/connectors.functions";
import { brokerCommand, STARTERS } from "@/lib/broker-command";
import { copy } from "@/lib/copy";
import { count } from "@/lib/format";
import { useLast } from "@/lib/use-last";
import { useAct } from "@/lib/use-shell";

import { AttachConnector } from "./attach-connector";
import { kindName } from "./connector-picker";
import { isUsable, stepsLeft } from "./setup";
import { useRunning } from "./use-running";

type Props = { group: Group; running: Running[]; onBack: () => void };

export function GroupPage({ group, running, onBack }: Props) {
  const act = useAct();
  const [ask, question] = useAsk();
  const { allow, stop } = useRunning(ask);
  const [attaching, setAttaching] = useState(false);
  const [signingIn, setSigningIn] = useState<Connector | null>(null);
  const { name, connectors } = group;
  const waiting = running.filter((one) => one.waiting);
  const working = running.filter((one) => !one.waiting);

  const change = (what: { project?: string; env?: string; stepUp?: boolean }, done?: string) =>
    act(() => changeGroup({ data: { name, ...what } }), { done });
  const places = usePlaceOptions();
  const move = (project: string) => change({ project, env: places.environments(project)[0]?.value });

  const remove = () =>
    ask({
      title: `Delete ${name}?`,
      body: `${losing(running.length)}Its connectors and their keys go too.`,
      action: "Delete group",
      run: async () => {
        const gone = await act(() => deleteGroup({ data: { name, id: group.id } }), { done: `${name} deleted` });
        if (gone === false) return false;
        onBack();
      },
    });
  const detach = (connector: Connector) =>
    ask({
      title: `Remove ${connector.name}?`,
      body: `Agents in ${name} can't use it any more. The key saved for it goes too.`,
      action: "Remove",
      run: async () =>
        (await act(() => removeConnector({ data: { group: name, id: connector.id } }), {
          done: `${connector.name} removed`,
        })) !== false,
    });

  return (
    <Page
      title={name}
      actions={
        <>
          <Button icon="Back" onClick={onBack}>
            All groups
          </Button>
          <Menu
            label={`More for ${name}`}
            acts={[{ label: "Delete group", icon: "Trash", danger: true, run: remove }]}
          />
        </>
      }
    >
      <Column>
        {waiting.map((one, index) => (
          <div className="card ask" key={one.id}>
            <span className="key-disc">
              <Icon name="Agent" />
            </span>
            <div>
              <b>{one.who} started an agent</b>
              <p>
                It runs on <code>{one.computer}</code> and gets nothing until you let it in.
              </p>
            </div>
            <span className="two-btn">
              <Button aria-label={`Stop it, ${one.who}'s agent`} onClick={() => stop(one)}>
                Stop it
              </Button>
              <Button
                look={index ? "line" : "main"}
                aria-label={`Let it in, ${one.who}'s agent`}
                onClick={() => allow(one, group)}
              >
                Let it in
              </Button>
            </span>
          </div>
        ))}
        {isUsable(group) ? (
          <StartAgent group={name} />
        ) : (
          <SetUp group={group} onProject={move} onAttach={() => setAttaching(true)} onSignIn={setSigningIn} />
        )}
        <Section
          title="What it can reach"
          actions={
            connectors.length > 0 && (
              <Button icon="Plus" onClick={() => setAttaching(true)}>
                Attach connector
              </Button>
            )
          }
        >
          {connectors.length ? (
            <div className="lines reach">
              {connectors.map((one) => (
                <ConnectorLine
                  key={one.id}
                  connector={one}
                  onSignIn={() => setSigningIn(one)}
                  onRemove={() => detach(one)}
                />
              ))}
            </div>
          ) : (
            <p className="dim">Nothing yet. Attach GitHub, Linear, Stripe or another service, or add your own.</p>
          )}
        </Section>
        {working.length > 0 && (
          <Section title="Running now">
            <div className="lines">
              {working.map((one) => (
                <div key={one.id}>
                  <span className="grow">
                    <span>{one.who}</span>
                    <small suppressHydrationWarning>
                      On {one.computer}, {minutesLeft(one.until)}
                    </small>
                  </span>
                  <Button look="ghost" aria-label={`Stop ${one.who}'s agent`} onClick={() => stop(one)}>
                    Stop
                  </Button>
                </div>
              ))}
            </div>
          </Section>
        )}
        {group.project && (
          <Section title="Settings">
            <div className="pair">
              <Field label="Project">
                <Pick label="Project" value={group.project} onPick={move} options={places.projects} />
              </Field>
              <Field label="Environment">
                <Pick
                  label="Environment"
                  value={group.env ?? ""}
                  placeholder="Every environment"
                  onPick={(env) => change({ env })}
                  options={places.environments(group.project)}
                />
              </Field>
            </div>
            <Choice
              as="switch"
              checked={group.stepUp}
              onChange={(stepUp) =>
                change({ stepUp }, stepUp ? "People confirm with a code first" : "No code is needed now")
              }
              label="Ask for a code each time"
              hint="The person confirms it's them before an agent starts."
            />
          </Section>
        )}
      </Column>
      <AttachConnector group={name} open={attaching} onClose={() => setAttaching(false)} />
      <SignIn group={name} connector={signingIn} onClose={() => setSigningIn(null)} />
      {question}
    </Page>
  );
}

const losing = (agents: number) =>
  agents ? `${count(agents, "agent")} running with it ${agents === 1 ? "loses" : "lose"} access right away. ` : "";

const minutesLeft = (until: string) =>
  `${count(Math.max(1, Math.round((new Date(until).getTime() - Date.now()) / 60_000)), "minute")} left`;

type LineProps = { connector: Connector; onSignIn: () => void; onRemove: () => void };

function ConnectorLine({ connector, onSignIn, onRemove }: LineProps) {
  const { name, brand, kind, host, into, state } = connector;
  const verb = state === "again" ? "Sign in again" : "Sign in";
  return (
    <div>
      <ServiceMark name={name} brand={brand} />
      <span className="grow">
        <span>{name}</span>
        <small title={host}>
          {{ ready: host, waiting: "Sign in once to finish", again: "Its sign-in ran out" }[state]}
        </small>
      </span>
      {state === "ready" ? (
        <Badge tone="good">Ready</Badge>
      ) : (
        <Button aria-label={`${verb} to ${name}`} onClick={onSignIn}>
          {verb}
        </Button>
      )}
      <Menu
        label={`More for ${name}, ${kindName(kind)}`}
        acts={[
          !!into && { label: `Copy ${into}`, icon: "Copy", run: () => copy(into, "Name") },
          { label: "Remove", icon: "Trash", danger: true, line: !!into, run: onRemove },
        ]}
      />
    </div>
  );
}

type SetUpProps = {
  group: Group;
  onProject: (id: string) => void;
  onAttach: () => void;
  onSignIn: (connector: Connector) => void;
};

function SetUp({ group, onProject, onAttach, onSignIn }: SetUpProps) {
  const { projects } = usePlaceOptions();
  const { connectors } = group;
  const [next] = stepsLeft(group);
  const steps = [
    { done: !!group.project, words: "Pick the project it works in" },
    { done: connectors.length > 0, words: "Attach what it may use" },
    ...(connectors[0] ? [{ done: false, words: `Sign in to ${connectors[0].name}` }] : []),
    { done: false, words: "Start an agent" },
  ];
  const now = steps.findIndex((step) => !step.done);
  return (
    <Section title="Set it up">
      <div className="card setup-card">
        <ol className="key-steps">
          {steps.map(({ done, words }, index) => (
            <li
              key={words}
              data-done={done || undefined}
              data-now={index === now || undefined}
              aria-current={index === now ? "step" : undefined}
            >
              <i aria-hidden="true">{done ? <Icon name="Check" /> : index + 1}</i>
              <span>
                {words}
                {done && <span className="sr-only">, done</span>}
              </span>
            </li>
          ))}
        </ol>
        {next?.what === "project" ? (
          <Field label="Project">
            <Pick
              label="Project for this group"
              value=""
              placeholder={projects.length ? "Pick a project" : "Create a project first"}
              disabled={!projects.length}
              onPick={onProject}
              options={projects}
            />
          </Field>
        ) : (
          <div className="card-foot">
            {next?.what === "signin" ? (
              <Button look="main" onClick={() => onSignIn(next.connector)}>
                {next.words}
              </Button>
            ) : (
              <Button look="main" icon="Plus" onClick={onAttach}>
                Attach a connector
              </Button>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}

function StartAgent({ group }: { group: string }) {
  const [starter, setStarter] = useState("claude");
  const [proxy, setProxy] = useState(false);
  const command = brokerCommand(group, starter, proxy);
  return (
    <Section title="Start an agent" note="Paste this where you work. The agent gets only what is on this page.">
      <Segments label="Agent" value={starter} onPick={setStarter} options={STARTERS} />
      <div className="value-box">
        <code>{command}</code>
        <IconButton icon="Copy" label="Copy the command" onClick={() => copy(command, "Command")} />
      </div>
      <p className="dim">
        It runs for 15 minutes. The first agent on each computer waits here until an admin lets it in.
        {starter === "other" && (
          <>
            {" "}
            Put your own command in place of <code>your-command</code>.
          </>
        )}
      </p>
      <details className="fold">
        <summary>More ways to start it</summary>
        <div>
          <Choice
            as="switch"
            checked={proxy}
            onChange={setProxy}
            label="Keep keys out of the agent's reach"
            hint="EnvSync adds the key to each web call on its way out, so the agent never holds it."
          />
          <p className="dim">
            New computer? Run <code>envsync auth login</code> there once, and tick agent access to Token Vault when it asks.
          </p>
        </div>
      </details>
    </Section>
  );
}

type SignInProps = { group: string; connector: Connector | null; onClose: () => void };

function SignIn({ group, connector, onClose }: SignInProps) {
  const act = useAct();
  const name = useLast(connector)?.name;
  const submit = async () => {
    const page = connector && (await act(() => authorizeConnector({ data: { group, id: connector.id } })));
    if (page) window.location.assign(page);
    return false;
  };
  return (
    <FormDialog
      open={connector !== null}
      onClose={onClose}
      title={`Sign in to ${name}`}
      note={`${name} asks you to allow EnvSync, then brings you back here.`}
      submit="Continue"
      onSubmit={submit}
    />
  );
}
