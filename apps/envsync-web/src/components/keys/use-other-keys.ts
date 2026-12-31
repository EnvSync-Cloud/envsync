import { loadKeys } from "@/data/keys.functions";
import type { Environment } from "@/data/session.functions";
import { type KeyKind, otherKind } from "@/lib/keys";
import { useLoaded } from "@/lib/use-loaded";
import { useProject } from "@/lib/use-shell";

/** The keys of the other kind, because one environment can't hold a key as both. Undefined until they are here. */
export function useOtherKeys(open: boolean, kind: KeyKind, environments: Environment[]) {
  const project = useProject();
  const other = otherKind(kind);
  const none = !project.secrets;
  const envIds = environments.map(({ id }) => id);
  const id = open && !none ? [project.id, other, ...envIds].join("/") : null;
  const { data, problem } = useLoaded(id, null, () => loadKeys({ data: { projectId: project.id, envIds, kind: other } }));
  // The API checks this again, so a failed look only costs an earlier warning.
  return none || problem ? {} : data;
}
