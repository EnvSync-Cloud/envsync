import type { useAsk } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { type Group, letIn, type Running, stopRunning } from "@/data/agents.functions";
import { useAct } from "@/lib/use-shell";

/** Answers for an agent someone started: let it in, or stop it. */
export function useRunning(ask: ReturnType<typeof useAsk>[0]) {
  const act = useAct();
  const allow = async ({ id, who, computer }: Running, { name, project, env }: Group) => {
    if (!project) {
      toast.error(`${name} has no project yet`, { description: "Pick one on its page, then let the agent in." });
      return;
    }
    await act(() => letIn({ data: { id, project, env } }), {
      done: `${who}'s agent can use ${name}`,
      description: `It stays allowed on ${computer} next time too.`,
    });
  };
  const stop = ({ id, who, computer }: Running) =>
    ask({
      title: `Stop ${who}'s agent?`,
      body: `The agent on ${computer} loses what this group gives it. ${who} can start again, and then it waits here for a yes.`,
      action: "Stop agent",
      run: async () =>
        (await act(() => stopRunning({ data: id }), { done: `${who}'s agent is stopped` })) !== false,
    });
  return { allow, stop };
}
