import type { GetUserInviteByTokenResponse } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import { inviteAcceptUrl } from "@/lib/auth-entry";
import type { Ability, Team } from "@/lib/roles";
import { api, apiJson } from "@/server/api.server";
import { publicConfig, serverEnv } from "@/server/env.server";
import { eachOf } from "@/server/keys.server";
import { readStaff, roleBody } from "@/server/people.server";

export type { Member } from "@/server/people.server";

/** People, roles and teams together, because each says something about the others. */
export const loadStaff = createServerFn().handler(() => readStaff());
export type Staff = Awaited<ReturnType<typeof loadStaff>>;

type StoredInvite = GetUserInviteByTokenResponse["invite"];

async function readInvites() {
  // The generated type promises a single invitation here.
  const { invites } = await apiJson<{ invites: StoredInvite[] }>("/api/onboarding/user");
  return invites;
}

/** The API wants the invitation's token, which never leaves the server with a page. */
async function tokenOf(id: string) {
  const invite = (await readInvites()).find((one) => one.id === id);
  if (!invite) throw new AppError("That invitation is gone.", 404);
  return invite.invite_token;
}

export const loadInvites = createServerFn().handler(async () => {
  const invites = await readInvites();
  return invites
    .map((invite) => ({
      id: invite.id,
      email: invite.email,
      roleId: invite.role_id,
      accepted: invite.is_accepted,
      at: invite.created_at,
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
});
export type Invite = Awaited<ReturnType<typeof loadInvites>>[number];

export const inviteUser = createServerFn({ method: "POST" })
  .validator((data: { email: string; roleId: string }) => data)
  .handler(async ({ data: { email, roleId } }) => {
    await api.onboarding.createUserInvite({ email, role_id: roleId });
  });

/** The same address the API puts in the email. */
export const loadInviteLink = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    const { appUrl } = serverEnv();
    return inviteAcceptUrl({
      hosted: publicConfig().hosted,
      token: await tokenOf(data),
      dashboardUrl: appUrl,
      landingPageUrl: process.env.LANDING_PAGE_URL,
    });
  });

export const deleteInvite = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.onboarding.deleteUserInvite(data);
  });

export const setRole = createServerFn({ method: "POST" })
  .validator((data: { id: string; roleId: string; invited: boolean }) => data)
  .handler(async ({ data: { id, roleId, invited } }) => {
    if (invited) await api.onboarding.updateUserInvite(await tokenOf(id), { role_id: roleId });
    else await api.users.updateUserRole(id, { role_id: roleId });
  });

export const removeUser = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.users.deleteUser(data);
  });

type GrantPlaces = { id: string; name: string; environments: string[] }[];

/** The names of the projects each team was given, by team id. */
export const loadTeamProjects = createServerFn({ method: "POST" })
  .validator((projects: GrantPlaces) => projects)
  .handler(async ({ data: projects }) => {
    const places = projects.flatMap(({ id, name, environments }) => [
      { name, read: () => api.permissions.listAppGrants(id) },
      ...environments.map((env) => ({ name, read: () => api.permissions.listEnvTypeGrants(env) })),
    ]);
    const grants = await eachOf(places, async ({ name, read }) =>
      (await read()).filter((grant) => grant.subject_type === "team").map((grant) => [grant.subject_id, name]),
    );
    const names: Record<string, string[]> = {};
    for (const [team, name] of grants.flat() as [string, string][]) {
      const known = (names[team] ??= []);
      if (!known.includes(name)) known.push(name);
    }
    return names;
  });

type SaveTeam = Omit<Team, "id"> & {
  /** The team as it was. Missing for a new one. */
  before?: Team;
};

async function setTeamAccess(id: string, next: Pick<Team, "roleId" | "members">, before?: Team) {
  const had = before?.members ?? [];
  for (const user of next.members.filter((one) => !had.includes(one))) {
    await api.teams.addTeamMember(id, { user_id: user });
  }
  if (next.roleId !== (before?.roleId ?? null)) {
    if (next.roleId) await api.teams.assignTeamRole(id, { role_id: next.roleId });
    else await api.teams.unassignTeamRole(id);
  }
  for (const user of had.filter((one) => !next.members.includes(one))) {
    await api.teams.removeTeamMember(id, user);
  }
}

/** The API changes a team's details, role and members one at a time. */
export const saveTeam = createServerFn({ method: "POST" })
  .validator((data: SaveTeam) => data)
  .handler(async ({ data: { before, roleId, members, ...details } }) => {
    if (before) {
      await api.teams.updateTeam(before.id, details);
      return setTeamAccess(before.id, { roleId, members }, before);
    }
    const { id } = await api.teams.createTeam(details);
    try {
      await setTeamAccess(id, { roleId, members });
    } catch (error) {
      // A proof challenge retries this whole call. Deleting first would remove
      // the team the replayed create still points at.
      rethrowDpopChallenge(error);
      // Half a team would be made again by the next try.
      await api.teams.deleteTeam(id);
      throw error;
    }
  });

export const deleteTeam = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.teams.deleteTeam(data);
  });

export const saveRole = createServerFn({ method: "POST" })
  .validator((data: { id?: string; name: string; abilities: Ability[] }) => data)
  .handler(async ({ data: { id, name, abilities } }) => {
    const body = roleBody(name, abilities);
    // The type asks for `role_id`, which the API ignores.
    if (id) await api.roles.updateRole(id, { ...body, role_id: id });
    else await api.roles.createRole(body);
  });

export const deleteRole = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data }) => {
    await api.roles.deleteRole(data);
  });
