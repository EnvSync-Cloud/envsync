import { PlaceName } from "@/components/brand/place-name";
import { useShell } from "@/lib/use-shell";

/** Where an agent may work. Without an environment it is the whole project. */
export function Place({ project, env }: { project: string | null; env: string | null }) {
  const { projects } = useShell();
  if (env) return <PlaceName project={project} env={env} both />;
  const name = projects.find((one) => one.id === project)?.name;
  return <span className="dim">{name ? `${name} / every environment` : "It didn't say"}</span>;
}
