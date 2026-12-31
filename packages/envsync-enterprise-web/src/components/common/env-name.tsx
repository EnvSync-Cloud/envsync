import { EnvMark } from "@shell/components/ui/marks";
import type { Project } from "@shell/data/session.functions";
import { useShell } from "@shell/lib/use-shell";

type EnvNameProps = {
  projectId: string;
  envId: string;
  /** Puts the project's name in front. */
  both?: boolean;
};

export const environmentIn = (projects: readonly Project[], projectId: string, envId: string) =>
  projects.find((project) => project.id === projectId)?.environments.find((env) => env.id === envId);

export function EnvName({ projectId, envId, both }: EnvNameProps) {
  const { projects } = useShell();
  const env = environmentIn(projects, projectId, envId);
  const project = projects.find((one) => one.id === projectId);
  return (
    <span className="env-name">
      <EnvMark color={env?.color ?? "#888"} closed={env?.isProtected} />
      <span>
        {both && <span className="dim">{project?.name ?? "A deleted project"} / </span>}
        {env?.name ?? "A deleted environment"}
      </span>
    </span>
  );
}
