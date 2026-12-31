export const LEVELS = [
  { value: "viewer", label: "Viewer", hint: "Reads values" },
  { value: "editor", label: "Editor", hint: "Reads and changes values" },
  { value: "admin", label: "Admin", hint: "The highest level for this project" },
] as const;
export type Level = (typeof LEVELS)[number]["value"];

export const levelName = (level: Level) => LEVELS.find((one) => one.value === level)!.label;
const rank = (level: Level) => LEVELS.findIndex((one) => one.value === level);
const highest = (levels: Level[]) =>
  levels.reduce<Level | null>((top, one) => (top && rank(top) >= rank(one) ? top : one), null);

export type Subject = { type: "user" | "team"; subject: string };
/** What the API answers: one line for each level, so someone can have several in one place. */
export type GrantLine = { subject_type: "user" | "team"; subject_id: string; relation: Level };
export type Grant = Subject & {
  /** The one environment it covers, or null for all of them. */
  env: string | null;
  level: Level;
  /** Every level that is stored, which have to go together. */
  stored: Level[];
};

export const grantId = ({ type, subject, env }: Subject & { env: string | null }) => `${type}-${subject}-${env ?? "all"}`;

export function foldGrants(lines: readonly GrantLine[], env: string | null): Grant[] {
  const grants = new Map<string, Grant>();
  for (const { subject_type: type, subject_id: subject, relation } of lines) {
    const fresh: Grant = { type, subject, env, level: relation, stored: [] };
    const grant = grants.get(grantId(fresh)) ?? fresh;
    grant.stored.push(relation);
    grant.level = highest(grant.stored) ?? relation;
    grants.set(grantId(fresh), grant);
  }
  return [...grants.values()];
}

export type Source = { level: Level; from: string; env?: string };
/** `level` covers the whole project. It is null for someone who gets into single environments only. */
export type Reach = { id: string; level: Level | null; sources: Source[] };
type Member = { id: string; roleLevel: Level | null };
type TeamOf = { id: string; name: string; roleId: string | null; members: string[] };

/** Who gets in, and through what. */
export function whoGetsIn(members: readonly Member[], grants: readonly Grant[], teams: readonly TeamOf[]): Reach[] {
  return members.map(({ id, roleLevel }) => {
    const own = teams.filter((team) => team.members.includes(id));
    const sources: Source[] = [];
    if (roleLevel) {
      // The API adds up both, and doesn't say which of the two it was.
      const from = own.some((team) => team.roleId) ? "Their role or a team's role" : "Their role";
      sources.push({ level: roleLevel, from });
    }
    for (const { type, subject, level, env } of grants) {
      const place = env ? { env } : {};
      if (type === "user" && subject === id) sources.push({ level, from: "A direct grant", ...place });
      const team = type === "team" && own.find((one) => one.id === subject);
      if (team) sources.push({ level, from: `Team ${team.name}`, ...place });
    }
    const level = highest(sources.filter((source) => !source.env).map((source) => source.level));
    return { id, level, sources };
  });
}
