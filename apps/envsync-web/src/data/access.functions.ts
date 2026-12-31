import { createServerFn } from "@tanstack/react-start";

import { foldGrants, type Grant, type Level, type Subject, whoGetsIn } from "@/components/access/grants";
import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import { api, apiJson } from "@/server/api.server";
import { readTeams } from "@/server/people.server";

import { loadPeople } from "./projects.functions";

/** Who has access to a project, or null for someone the API doesn't tell. */
export const loadAccess = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; envIds: string[] }) => data)
  .handler(async ({ data: { projectId, envIds } }) => {
    try {
      const [people, teams, effective, whole, ...single] = await Promise.all([
        loadPeople(),
        readTeams(),
        api.permissions.getAppEffectiveAccess(projectId),
        api.permissions.listAppGrants(projectId),
        ...envIds.map((id) => api.permissions.listEnvTypeGrants(id)),
      ]);
      const grants = [
        ...foldGrants(whole, null),
        ...single.flatMap((lines, index) => foldGrants(lines, envIds[index]!)),
      ];
      const members = effective.map((one) => ({
        id: one.user_id,
        roleLevel: one.org_relation as Level | null,
      }));
      return {
        people,
        grants,
        teams: teams.map(({ id, name, color, members }) => ({ id, name, color, size: members.length })),
        reach: whoGetsIn(members, grants, teams),
      };
    } catch (error) {
      rethrowDpopChallenge(error);
      if (error instanceof AppError && error.status === 403) return null;
      throw error;
    }
  });

export type ProjectAccess = NonNullable<Awaited<ReturnType<typeof loadAccess>>>;

type Spot = Subject & { projectId: string; env: string | null };

function send(step: "grant" | "revoke", { projectId, env, type, subject }: Spot, relation: Level) {
  const place = env ? `env_type/${env}` : `app/${projectId}`;
  return apiJson(`/api/permission/${place}/${step}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subject_id: subject, subject_type: type, relation }),
  });
}

export const grantAccess = createServerFn({ method: "POST" })
  .validator((data: Spot & { level: Level }) => data)
  .handler(async ({ data: { level, ...spot } }) => {
    await send("grant", spot, level);
  });

/** The new level comes first, so the person is never without access in between. */
export const changeAccess = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; grant: Grant; level: Level }) => data)
  .handler(async ({ data: { projectId, grant, level } }) => {
    const spot = { ...grant, projectId };
    if (!grant.stored.includes(level)) await send("grant", spot, level);
    for (const old of grant.stored) if (old !== level) await send("revoke", spot, old);
  });

export const revokeAccess = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; grant: Grant }) => data)
  .handler(async ({ data: { projectId, grant } }) => {
    for (const level of grant.stored) await send("revoke", { ...grant, projectId }, level);
  });
