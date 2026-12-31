import { createServerFn } from "@tanstack/react-start";

import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import type { KeyEdit, KeyKind, Operation } from "@/lib/keys";
import { openSecrets, readTimeline, rollBackOne, writeKeys } from "@/server/key-writes.server";
import { eachOf, readKeys, type StoredKey } from "@/server/keys.server";

import { loadPeople } from "./projects.functions";
import type { Place } from "./recovery.functions";
import type { Project } from "./session.functions";

/** By environment. Null where this person is kept out. */
export type KeySets = Record<string, StoredKey[] | null>;

export const loadKeys = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; envIds: string[]; kind: KeyKind }) => data)
  .handler(async ({ data: { projectId, envIds, kind } }): Promise<KeySets> => {
    const sets = await eachOf(envIds, async (envId) => {
      try {
        return [envId, await readKeys(projectId, envId, kind)] as const;
      } catch (error) {
        rethrowDpopChallenge(error);
        if (error instanceof AppError && error.status === 403) return [envId, null] as const;
        throw error;
      }
    });
    return Object.fromEntries(sets);
  });

export const saveKeys = createServerFn({ method: "POST" })
  .validator((data: { place: Place; edits: KeyEdit[] }) => data)
  .handler(({ data: { place, edits } }) => writeKeys(place, edits));

/** Puts keys back to what they were before the last save, by way of the history that save left. */
export const undoKeys = createServerFn({ method: "POST" })
  .validator((data: { place: Place; edits: Omit<KeyEdit, "value">[] }) => data)
  .handler(async ({ data: { place, edits } }) => {
    const made = edits.filter(({ operation }) => operation === "CREATE");
    await writeKeys(place, made.map(({ key }) => ({ key, operation: "DELETE" })));
    for (const { key, operation } of edits) {
      if (operation === "CREATE") continue;
      const [, before] = await readTimeline(place, key, 2);
      if (!before) throw new AppError(`${key} has no earlier version to go back to.`, 404);
      await rollBackOne(place, key, before.pit_id, `Undo: ${operation === "DELETE" ? "Delete" : "Update"} ${key}`);
    }
  });

/** Several secrets at once, for the file someone asked to download. */
export const openForExport = createServerFn({ method: "POST" })
  .validator((data: Omit<Place, "kind"> & { keys: string[] }) => data)
  .handler(({ data: { keys, ...where } }) => openSecrets(where, keys));

export type Version = {
  id: string;
  message: string;
  by: string;
  at: string;
  operation: Operation;
  /** For a variable only. */
  value?: string;
};

export const loadVersions = createServerFn({ method: "POST" })
  .validator((data: { place: Place; key: string }) => data)
  .handler(async ({ data: { place, key } }): Promise<Version[]> => {
    const timeline = await readTimeline(place, key, 50);
    return timeline.map((entry) => ({
      id: entry.pit_id,
      message: entry.change_request_message,
      by: entry.user_id,
      at: entry.created_at,
      operation: entry.operation,
      ...(place.kind === "variables" && { value: entry.value }),
    }));
  });

export const rollBackKey = createServerFn({ method: "POST" })
  .validator((data: { place: Place; key: string; snapshot: string }) => data)
  .handler(({ data: { place, key, snapshot } }) => rollBackOne(place, key, snapshot, `Roll ${key} back`));

/** What the Variables and Secrets pages open with. */
export async function loadKeysPage(project: Project, kind: KeyKind) {
  const envIds = kind === "variables" || project.secrets ? project.environments.map(({ id }) => id) : [];
  const [sets, people] = await Promise.all([
    loadKeys({ data: { projectId: project.id, envIds, kind } }),
    loadPeople(),
  ]);
  return { sets, people };
}
