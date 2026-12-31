import "@tanstack/react-start/server-only";
import type { Environment } from "@/data/session.functions";

import { rethrowDpopChallenge } from "@/lib/app-error";

import { api } from "./api.server";
import { rememberSecretNames } from "./session.server";

export type KeyKind = "variables" | "secrets";
/** `value` is there for a variable only. A secret's value is asked for by itself, when someone opens it. */
export type StoredKey = { key: string; at: string; value?: string };

export async function readKeys(projectId: string, envId: string, kind: KeyKind): Promise<StoredKey[]> {
  const where = { app_id: projectId, env_type_id: envId };
  if (kind === "secrets") {
    const secrets = await api.secrets.getSecrets(where);
    // The list the API returns can carry a ciphertext or, when the vault read
    // misses, a point-in-time value. Neither belongs in the browser or the document.
    const listed = secrets.map(({ key, updated_at }) => ({ key, at: updated_at }));
    await rememberSecretNames(projectId, envId, listed.map(({ key }) => key));
    return listed;
  }
  const variables = await api.environmentVariables.getEnvs(where);
  return variables.map(({ key, value, updated_at }) => ({ key, at: updated_at, value }));
}

export type LastChange = { message: string; by: string; at: string; environment: string };

/** The newest save in a project, across its environments. */
export async function lastChange(
  projectId: string,
  environments: Pick<Environment, "id" | "name">[],
  secrets: boolean,
): Promise<LastChange | null> {
  const looks = environments.flatMap((env) => {
    const where = { app_id: projectId, env_type_id: env.id, page: 1, per_page: 1 };
    const reads = [api.environmentVariablesPointInTime.getEnvHistory(where)];
    if (secrets) reads.push(api.secretsPointInTime.getSecretHistory(where));
    return reads.map(async (read) => {
      const [pit] =
        (
          await read.catch((error: unknown) => {
            rethrowDpopChallenge(error);
            return null;
          })
        )?.pits ?? [];
      if (!pit) return null;
      const { change_request_message: message, user_id: by, created_at: at } = pit;
      return { message, by, at, environment: env.name };
    });
  });
  const found = (await Promise.all(looks)).filter((change) => change !== null);
  return found.sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}

/** Runs `work` on every item, a few at a time, so one page can't flood the API. */
export async function eachOf<T, R>(items: readonly T[], work: (item: T) => Promise<R>, atOnce = 6) {
  const results = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    for (let index = next++; index < items.length; index = next++) {
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, lane));
  return results;
}
