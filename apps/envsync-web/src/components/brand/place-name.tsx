import { EnvMark } from "@/components/ui/marks";
import { useShell } from "@/lib/use-shell";

/** An environment by name, with its project in front when the list spans several. */
export function PlaceName({ project, env, both }: { project?: string | null; env: string; both?: boolean }) {
  const { projects } = useShell();
  const home = projects.find((one) => one.id === project);
  const found = home?.environments.find((one) => one.id === env);
  return (
    <span className="env-name">
      <EnvMark color={found?.color ?? "#888"} closed={found?.isProtected} />
      <span>
        {both && <span className="dim">{home?.name ?? "A deleted project"} / </span>}
        {found?.name ?? "A deleted environment"}
      </span>
    </span>
  );
}

export function usePlaceOptions() {
  const { projects } = useShell();
  return {
    projects: projects.map(({ id, name }) => ({ value: id, label: name })),
    environments: (project: string) =>
      (projects.find((one) => one.id === project)?.environments ?? []).map((env) => ({
        value: env.id,
        label: env.name,
        color: env.color,
        protected: env.isProtected,
      })),
  };
}
