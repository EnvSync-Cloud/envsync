export type Ability =
  | "view"
  | "edit"
  | "admin"
  | "apiKeys"
  | "webhooks"
  | "billing"
  | "gpgKeys"
  | "certificates"
  | "audit";

export type Role = { id: string; name: string; builtIn: boolean; abilities: Ability[] };
export type Team = {
  id: string;
  name: string;
  description: string;
  color: string;
  roleId: string | null;
  members: string[];
};
type Staff = {
  users: { id: string; roleId: string }[];
  roles: Pick<Role, "id" | "builtIn" | "abilities">[];
  teams: Pick<Team, "roleId" | "members">[];
};

export const ABILITY_GROUPS: { name: string; items: [ability: Ability, name: string, hint: string][] }[] = [
  {
    name: "Core access",
    items: [
      ["view", "View", "See projects, variables and people"],
      ["edit", "Edit", "Change projects, secrets and variables"],
      ["admin", "Admin", "Everything, including deciding on requests"],
    ],
  },
  {
    name: "Features",
    items: [
      ["apiKeys", "API keys", "Counts only together with Admin"],
      ["webhooks", "Webhooks", "Counts only together with Admin"],
      ["billing", "Billing", "See the plan"],
    ],
  },
  {
    name: "Security",
    items: [
      ["gpgKeys", "GPG keys", "Sign and verify"],
      ["certificates", "Certificates", "Issue and revoke"],
      ["audit", "Audit logs", "Look through activity"],
    ],
  },
];

const grantsAdmin = (role: Pick<Role, "builtIn" | "abilities">) =>
  role.builtIn || role.abilities.includes("admin");

export function accessLevel(role: Role) {
  if (grantsAdmin(role)) return "Admin";
  if (role.abilities.includes("edit")) return "Can edit";
  return role.abilities.includes("view") ? "Can view" : "Limited";
}

export function alsoCovers(role: Role) {
  if (grantsAdmin(role)) return "Everything";
  const names = ABILITY_GROUPS.slice(1)
    .flatMap((group) => group.items)
    .filter(([ability]) => role.abilities.includes(ability))
    .map(([, name]) => name);
  return names.join(", ") || "Nothing more";
}

const adminRoles = (staff: Staff) =>
  new Set(staff.roles.filter(grantsAdmin).map((role) => role.id));

/** An admin only because a team they are in has an admin role. */
export function adminThroughTeam(staff: Staff, user: Staff["users"][number]) {
  const admin = adminRoles(staff);
  return (
    !admin.has(user.roleId) &&
    staff.teams.some((team) => admin.has(team.roleId ?? "") && team.members.includes(user.id))
  );
}

/** The API guards against this only when someone is removed, so every other change asks here first. */
export function leavesNoAdmin(staff: Staff) {
  const admin = adminRoles(staff);
  return !staff.users.some((user) => admin.has(user.roleId) || adminThroughTeam(staff, user));
}

export const NO_ADMIN = "That would leave nobody as Org Admin. Make someone else one first.";

export const roleOptions = (roles: Role[]) =>
  roles.map(({ id, name, builtIn }) => ({ value: id, label: name, hint: builtIn ? "Everything" : undefined }));
