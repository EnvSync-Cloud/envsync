import { createServerFn } from "@tanstack/react-start";

import { unlessDpopChallenge } from "@/lib/app-error";
import { DAY } from "@/lib/format";
import { compareKeys, type KeyKind } from "@/lib/keys";
import { api, apiJson } from "@/server/api.server";
import { eachOf, readKeys } from "@/server/keys.server";

import type { briefOf } from "./projects.functions";
import type { Snapshot } from "./recovery.functions";

type Brief = ReturnType<typeof briefOf>;
const kindsOf = ({ secrets }: Brief): KeyKind[] => (secrets ? ["variables", "secrets"] : ["variables"]);
const placesOf = (project: Brief) =>
  project.environments.flatMap((env) => kindsOf(project).map((kind) => ({ env, kind })));

/** `variables` and `secrets` are null where this person can't look. */
export type EnvCount = { variables: number | null; secrets: number | null; missing: number };

export const loadEnvCounts = createServerFn({ method: "POST" })
  .validator((project: Brief) => project)
  .handler(async ({ data: project }): Promise<Record<string, EnvCount>> => {
    const sets = await eachOf(placesOf(project), async ({ env, kind }) => {
      const keys = await readKeys(project.id, env.id, kind).catch(unlessDpopChallenge(null));
      return { env, kind, keys };
    });
    const rows = kindsOf(project).flatMap((kind) =>
      compareKeys(sets.flatMap(({ env, keys, ...set }) => (keys && set.kind === kind ? [{ env, keys }] : []))),
    );
    const size = (envId: string, kind: KeyKind) =>
      sets.find((set) => set.env.id === envId && set.kind === kind)?.keys?.length ?? null;
    return Object.fromEntries(
      project.environments.map(({ id }) => [
        id,
        {
          variables: size(id, "variables"),
          secrets: size(id, "secrets"),
          missing: rows.filter((row) => row.missing.some((env) => env.id === id)).length,
        },
      ]),
    );
  });

const LINES = 6;
export type RecentChange = Snapshot & { envId: string; kind: KeyKind };

/** The newest saves in the project, and always the last one of each environment. */
export const loadRecentChanges = createServerFn({ method: "POST" })
  .validator((project: Brief) => project)
  .handler(async ({ data: project }): Promise<RecentChange[]> => {
    const found = await eachOf(placesOf(project), async ({ env, kind }) => {
      const page = { app_id: project.id, env_type_id: env.id, page: 1, per_page: LINES };
      const read =
        kind === "secrets"
          ? api.secretsPointInTime.getSecretHistory(page)
          : api.environmentVariablesPointInTime.getEnvHistory(page);
      // Someone may be kept out of one environment, and the rest still counts.
      const { pits } = await read.catch(unlessDpopChallenge({ pits: [] }));
      return pits.map((pit) => ({
        id: pit.id,
        envId: env.id,
        kind,
        message: pit.change_request_message,
        by: pit.user_id,
        at: pit.created_at,
        changes: pit.changes_count,
      }));
    });
    return found.flat().sort((a, b) => b.at.localeCompare(a.at));
  });

export type EndingToken = { id: string; name: string; expiresAt: string };

/** Service tokens that ran out, or will within two weeks. */
export const loadEndingTokens = createServerFn({ method: "POST" })
  .validator((projectId: string) => projectId)
  .handler(async ({ data: projectId }): Promise<EndingToken[]> => {
    type Token = { id: string; name: string; expires_at: string | null };
    const tokens = await apiJson<Token[]>(`/api/service_token?app_id=${encodeURIComponent(projectId)}`);
    return tokens
      .flatMap(({ id, name, expires_at }) => (expires_at ? [{ id, name, expiresAt: expires_at }] : []))
      .filter(({ expiresAt }) => new Date(expiresAt).getTime() < Date.now() + 14 * DAY);
  });

export type AccessSummary = { people: string[]; teams: number; partial: number };

/** Who was given this project, or only some of its environments. */
export const loadAccessSummary = createServerFn({ method: "POST" })
  .validator((project: Brief) => project)
  .handler(async ({ data: { id, environments } }): Promise<AccessSummary> => {
    const [whole, ...parts] = await Promise.all([
      api.permissions.listAppGrants(id),
      ...environments.map((env) => api.permissions.listEnvTypeGrants(env.id)),
    ]);
    const subjects = (grants: typeof whole) =>
      new Set(grants.map(({ subject_type, subject_id }) => `${subject_type}/${subject_id}`));
    const all = subjects(whole);
    const some = [...subjects(parts.flat())].filter((subject) => !all.has(subject));
    const people = [...all].filter((subject) => subject.startsWith("user/"));
    return {
      people: people.map((subject) => subject.slice("user/".length)),
      teams: all.size - people.length,
      partial: some.length,
    };
  });
