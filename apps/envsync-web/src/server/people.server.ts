import "@tanstack/react-start/server-only";
import type { RoleResponse, UserResponse } from "@envsync-cloud/envsync-ts-sdk";

import type { Ability, Role, Team } from "@/lib/roles";

import { AppError, rethrowDpopChallenge } from "@/lib/app-error";

import { api, apiJson } from "./api.server";
import { eachOf } from "./keys.server";

const PER_PAGE = 100;

/** The API answers with 50 rows unless asked, and the generated client can't ask. */
export async function everyPage<T>(path: string, search = "") {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const next = await apiJson<T[]>(`${path}?page=${page}&per_page=${PER_PAGE}${search}`);
    rows.push(...next);
    if (next.length < PER_PAGE) return rows;
  }
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

export async function readMembers() {
  // The types leave out `last_login`, which the API does send.
  const users = await everyPage<UserResponse & { last_login?: string | null }>("/api/user");
  return users
    .map((user) => ({
      id: user.id,
      name: user.full_name || user.email,
      email: user.email,
      picture: user.profile_picture_url,
      roleId: user.role_id,
      lastSeen: user.last_login ?? null,
    }))
    .sort(byName);
}
export type Member = Awaited<ReturnType<typeof readMembers>>[number];

const COLUMNS = {
  view: "can_view",
  edit: "can_edit",
  admin: "is_admin",
  apiKeys: "have_api_access",
  webhooks: "have_webhook_access",
  billing: "have_billing_options",
  gpgKeys: "have_gpg_access",
  certificates: "have_cert_access",
  audit: "have_audit_access",
} as const satisfies Record<Ability, keyof RoleResponse>;
const ABILITIES = Object.keys(COLUMNS) as Ability[];

/** Admin needs the rest with it: the API lets an admin manage keys only when the role has both. */
export function roleBody(name: string, abilities: Ability[]) {
  const has = (ability: Ability) => abilities.includes("admin") || abilities.includes(ability);
  const columns = ABILITIES.map((ability) => [COLUMNS[ability], has(ability)]);
  return { name, ...(Object.fromEntries(columns) as Record<(typeof COLUMNS)[Ability], boolean>) };
}

export async function readRoles(): Promise<Role[]> {
  const roles = await everyPage<RoleResponse>("/api/role");
  return roles
    .sort(
      (a, b) =>
        Number(b.is_master) - Number(a.is_master) ||
        a.created_at.localeCompare(b.created_at) ||
        byName(a, b),
    )
    .map((role) => ({
      id: role.id,
      name: role.name,
      builtIn: role.is_master,
      abilities: ABILITIES.filter((ability) => role[COLUMNS[ability]]),
    }));
}

/** The API's list leaves out who is in a team, so each team is read by itself. */
export async function readTeams(): Promise<Team[]> {
  const list = await everyPage<{ id: string }>("/api/team");
  const teams = await eachOf(list, ({ id }) =>
    api.teams.getTeam(id).catch((error: unknown) => {
      rethrowDpopChallenge(error);
      // Someone deleted it after the list was made.
      if (error instanceof AppError && error.status === 404) return null;
      throw error;
    }),
  );
  return teams
    .filter((team) => team !== null)
    .map((team) => ({
      id: team.id,
      name: team.name,
      description: team.description ?? "",
      color: team.color,
      roleId: team.role_id ?? null,
      members: team.members.map((member) => member.user_id),
    }))
    .sort(byName);
}

export async function readStaff() {
  const [users, roles, teams] = await Promise.all([readMembers(), readRoles(), readTeams()]);
  return { users, roles, teams };
}
