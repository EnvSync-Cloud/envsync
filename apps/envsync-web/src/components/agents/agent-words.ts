import type { Tone } from "@/components/ui/marks";
import type { Action, Agent } from "@/data/agents.functions";
import { useShell } from "@/lib/use-shell";

export const MAY: Record<Action, string> = { read: "Read it", inject: "Run with it" };
export const MAY_OPTIONS = [
  { value: "inject", label: "Run with them", hint: "The value goes into a command. The agent never sees it." },
  { value: "read", label: "Read them", hint: "The agent sees the value itself." },
];
export const STATE: Record<Agent["status"], [Tone, string]> = {
  active: ["good", "Active"],
  ended: ["warn", "Token ended"],
  revoked: ["bad", "Revoked"],
};

/** A place as plain text, for sentences and labels. */
export function usePlaceWords() {
  const { projects } = useShell();
  return (project: string | null, env: string | null) => {
    const home = projects.find((one) => one.id === project);
    const found = home?.environments.find((one) => one.id === env);
    return [home?.name ?? "a deleted project", found?.name].filter(Boolean).join(", ");
  };
}
