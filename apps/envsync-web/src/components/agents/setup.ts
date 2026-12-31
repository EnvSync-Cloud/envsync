import type { AgentsPage, Connector, Group } from "@/data/agents.functions";

export type Step =
  | { what: "project" | "connector"; words: string }
  | { what: "signin"; words: string; connector: Connector };

/** What is left to do before an agent can work with a group, in order. */
export function stepsLeft({ project, connectors }: Group): Step[] {
  const steps: Step[] = [];
  if (!project) steps.push({ what: "project", words: "Pick a project" });
  if (!connectors.length) steps.push({ what: "connector", words: "Attach a connector" });
  for (const connector of connectors) {
    if (connector.state !== "ready") steps.push({ what: "signin", words: `Sign in to ${connector.name}`, connector });
  }
  return steps;
}

export const isUsable = ({ project, connectors }: Group) =>
  !!project && connectors.some((one) => one.state === "ready");

export const runningWith = (running: AgentsPage["running"], group: Group) =>
  running.filter((one) => one.group === group.name);

