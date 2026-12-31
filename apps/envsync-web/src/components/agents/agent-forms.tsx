import { usePlaceOptions } from "@/components/brand/place-name";
import { QuickForm, required } from "@/components/ui/quick-form";
import { toast } from "@/components/ui/toast";
import { type Action, addAgent, addRule, type Agent } from "@/data/agents.functions";
import { useLast } from "@/lib/use-last";
import { useAct, useShell } from "@/lib/use-shell";

import { MAY_OPTIONS } from "./agent-words";

const LASTS = [
  { value: "5", label: "5 minutes" },
  { value: "15", label: "15 minutes" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
];

type AddProps = {
  open: boolean;
  onClose: () => void;
  agents: Agent[];
  onMade: (made: { id: string; token: string }) => void;
};

export function AddAgent({ open, onClose, agents, onMade }: AddProps) {
  const { projects } = useShell();
  const places = usePlaceOptions();
  const act = useAct();
  const nameProblem = (typed: string) => {
    if (!typed.trim()) return "Give it a name you'll know later.";
    return agents.some((one) => one.name === typed.trim()) && "Another agent has this name. Try a different one.";
  };
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title="Add agent"
      note="For an agent or a build machine that signs in by itself. On your own computer, use an Access Group instead."
      submit="Add agent"
      start={() => ({
        name: "",
        kind: "agent",
        deviceKey: "",
        minutes: "15",
        project: projects[0]?.id ?? "",
        env: projects[0]?.environments[0]?.id ?? "",
        action: "inject",
      })}
      fields={[
        {
          id: "kind",
          label: "Type",
          as: "tabs",
          options: [
            { value: "agent", label: "An agent" },
            { value: "ci", label: "A build machine" },
          ],
        },
        {
          id: "name",
          label: "Name",
          placeholder: "support-helper",
          check: ({ name }) => nameProblem(name),
        },
        {
          id: "deviceKey",
          label: "Its public key",
          as: "area",
          placeholder: "-----BEGIN PUBLIC KEY-----",
          hint: "The token works only together with this key, so nobody else can use it. The private half stays on the machine.",
          check: required("deviceKey", "Paste the machine's public key."),
        },
        { id: "minutes", label: "Each token lasts", as: "pick", options: LASTS },
        {
          id: "project",
          label: "Works in",
          as: "pick",
          half: true,
          options: places.projects,
          then: (project) => ({ env: places.environments(project)[0]?.value ?? "" }),
        },
        {
          id: "env",
          label: "Environment",
          as: "pick",
          half: true,
          options: ({ project }) => places.environments(project),
        },
        {
          id: "action",
          label: "With the secrets there, it may",
          as: "pick",
          show: () => projects.length > 0,
          options: MAY_OPTIONS,
        },
      ]}
      onSave={async ({ name, kind, deviceKey, minutes, project, env, action }) => {
        const rule = project && env ? { project, env, path: "/", action: action as Action } : null;
        const made = await act(() =>
          addAgent({
            data: {
              name: name.trim(),
              kind: kind as Agent["kind"],
              deviceKey: deviceKey.trim(),
              minutes: Number(minutes),
              rule,
            },
          }),
        );
        if (made === false) return false;
        if (!made.ruled) toast.error("It can't use anything yet", { description: "Add a place from its details." });
        onMade(made);
      }}
    />
  );
}

/** What the "Allow" dialog starts with. Only the agent is needed. */
export type Allowing = { agent: string; project?: string | null; env?: string | null; action?: Action };

type AllowProps = { asked: Allowing | null; onClose: () => void; agents: Agent[] };

export function AllowPlace({ asked, onClose, agents }: AllowProps) {
  const { projects } = useShell();
  const places = usePlaceOptions();
  const act = useAct();
  const last = useLast(asked);
  const agent = agents.find((one) => one.id === last?.agent);
  return (
    <QuickForm
      open={asked !== null}
      onClose={onClose}
      title={`Let ${agent?.name ?? "it"} use secrets`}
      submit="Allow"
      start={() => {
        const project = asked?.project ?? projects[0]?.id ?? "";
        return {
          project,
          env: asked?.env ?? places.environments(project)[0]?.value ?? "",
          path: "/",
          action: asked?.action ?? "inject",
        };
      }}
      fields={[
        {
          id: "project",
          label: "Project",
          as: "pick",
          half: true,
          options: places.projects,
          then: (project) => ({ env: places.environments(project)[0]?.value ?? "" }),
        },
        {
          id: "env",
          label: "Environment",
          as: "pick",
          half: true,
          options: ({ project }) => places.environments(project),
          check: required("env", "Pick an environment."),
        },
        { id: "action", label: "It may", as: "pick", options: MAY_OPTIONS },
        {
          id: "path",
          label: "Folder",
          as: "code",
          hint: "A single / means every secret there.",
          check: ({ path }) =>
            !/^\/[\w\-/]*$/.test(path) && "Start with / and use letters, numbers and dashes.",
        },
      ]}
      onSave={async (form) => {
        if (!agent) return false;
        const rule = { ...form, action: form.action as Action };
        const same = agent.rules.some(
          (one) =>
            one.project === rule.project &&
            one.env === rule.env &&
            one.path === rule.path &&
            one.action === rule.action,
        );
        if (same) {
          toast.success("It can already do that");
          return;
        }
        return (
          (await act(() => addRule({ data: { agent: agent.id, ...rule } }), {
            done: `${agent.name} can use it now`,
          })) !== false
        );
      }}
    />
  );
}
