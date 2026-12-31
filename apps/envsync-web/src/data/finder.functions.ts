import { createServerFn } from "@tanstack/react-start";

import { unlessDpopChallenge } from "@/lib/app-error";
import { api } from "@/server/api.server";
import { eachOf, readKeys } from "@/server/keys.server";
import { readProjects } from "@/server/projects.server";

export type FoundKey = {
  key: string;
  kind: "secrets" | "variables";
  projectId: string;
  project: string;
  environments: string[];
};
export type FoundPerson = { id: string; name: string; email: string };

const PROJECTS = 30;
const RESULTS = 20;

/** Looks through key names. The values the API sends along never leave the server. */
export const findKeys = createServerFn({ method: "POST" })
  .validator((query: string) => query.trim().toLowerCase().slice(0, 100))
  .handler(async ({ data: query }): Promise<FoundKey[]> => {
    if (!query) return [];
    const words = query.split(/\s+/);
    const projects = (await readProjects()).slice(0, PROJECTS);
    const places = projects.flatMap((project) =>
      project.environments.flatMap((env) => {
        const kinds: FoundKey["kind"][] = project.secrets ? ["variables", "secrets"] : ["variables"];
        return kinds.map((kind) => ({ project, env, kind }));
      }),
    );
    const found = new Map<string, FoundKey>();
    await eachOf(places, async ({ project, env, kind }) => {
      // Someone may not be allowed into every environment, and the rest still counts.
      for (const { key } of await readKeys(project.id, env.id, kind).catch(unlessDpopChallenge([]))) {
        const line = `${key} ${project.name}`.toLowerCase();
        if (!words.every((word) => line.includes(word))) continue;
        const id = `${project.id}/${kind}/${key}`;
        const entry = found.get(id);
        if (entry) entry.environments.push(env.id);
        else {
          const { id: projectId, name } = project;
          found.set(id, { key, kind, projectId, project: name, environments: [env.id] });
        }
      }
    });
    return [...found.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(0, RESULTS);
  });

export const findPeople = createServerFn().handler(async (): Promise<FoundPerson[]> => {
  const users = await api.users.getUsers();
  return users.map((user) => ({ id: user.id, name: user.full_name, email: user.email }));
});
