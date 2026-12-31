import { createServerFn } from "@tanstack/react-start";

import { changedKeys } from "@/components/recovery/changed-keys";
import { AppError, rethrowDpopChallenge } from "@/lib/app-error";
import { DAY } from "@/lib/format";
import { api } from "@/server/api.server";
import type { KeyKind } from "@/server/keys.server";

export type Place = { projectId: string; envId: string; kind: KeyKind };
export type Snapshot = { id: string; message: string; by: string; at: string; changes: number };
export type HistoryRange = { days?: number; from?: string; to?: string };

const PAGE = 100;
const whereOf = ({ projectId, envId }: Place) => ({ app_id: projectId, env_type_id: envId });

async function readHistory(place: Place, range: HistoryRange, page = 1, size = PAGE) {
  const { days, from, to } = range;
  const body = {
    ...whereOf(place),
    page,
    per_page: size,
    from_created_at: days ? new Date(Date.now() - days * DAY).toISOString() : from,
    to_created_at: to,
  };
  const { pits, totalPages } =
    place.kind === "secrets"
      ? await api.secretsPointInTime.getSecretHistory(body)
      : await api.environmentVariablesPointInTime.getEnvHistory(body);
  const items = pits.map(
    (pit): Snapshot => ({
      id: pit.id,
      message: pit.change_request_message,
      by: pit.user_id,
      at: pit.created_at,
      changes: pit.changes_count,
    }),
  );
  return { items, more: page < totalPages };
}

/** The newest snapshots in the range, and the one the environment runs on now. */
export const loadHistory = createServerFn({ method: "POST" })
  .validator((data: Place & { range: HistoryRange }) => data)
  .handler(async ({ data: { range, ...place } }) => {
    const { days, from, to } = range;
    const backwards = !!from && !!to && from > to;
    try {
      const [found, newest] = await Promise.all([
        backwards ? { items: [], more: false } : readHistory(place, range),
        days || from || to ? readHistory(place, {}, 1, 1) : null,
      ]);
      return { ...found, current: (newest ?? found).items[0] ?? null, denied: false };
    } catch (error) {
      rethrowDpopChallenge(error);
      if (!(error instanceof AppError) || error.status !== 403) throw error;
      return { items: [] as Snapshot[], more: false, current: null, denied: true };
    }
  });

export const loadOlder = createServerFn({ method: "POST" })
  .validator((data: Place & { range: HistoryRange; page: number }) => data)
  .handler(({ data: { range, page, ...place } }) => readHistory(place, range, page));

type Stored = { key: string; value: string }[];
const byKey = (stored: Stored) => new Map(stored.map(({ key, value }) => [key, value]));

const readNow = (place: Place) =>
  place.kind === "secrets"
    ? api.secrets.getSecrets(whereOf(place))
    : api.environmentVariables.getEnvs(whereOf(place));

const readSnapshot = (place: Place, id: string) =>
  place.kind === "secrets"
    ? api.secretsPointInTime.getSecretsAtPointInTime({ ...whereOf(place), pit_id: id })
    : api.environmentVariablesPointInTime.getEnvsAtPointInTime({ ...whereOf(place), pit_id: id });

/** What differs between a snapshot and another one, or the environment as it is now. */
export const loadChanges = createServerFn({ method: "POST" })
  .validator((data: Place & { snapshot: string; against: string | null }) => data)
  .handler(async ({ data: { snapshot, against, ...place } }) => {
    // Rotation changes a value without a snapshot, so "now" is read from the keys and not from history.
    const [before, after] = await Promise.all([
      against ? readSnapshot(place, against) : readNow(place),
      readSnapshot(place, snapshot),
    ]);
    return changedKeys(byKey(before), byKey(after), place.kind === "variables");
  });

export const revealCurrentSecret = createServerFn({ method: "POST" })
  .validator((data: Omit<Place, "kind"> & { key: string }) => data)
  .handler(async ({ data: { projectId, envId, key } }) => {
    const [secret] = await api.secrets.revealSecrets({ app_id: projectId, env_type_id: envId, keys: [key] });
    if (!secret) throw new AppError("This secret isn't there anymore.", 404);
    return secret.value;
  });

/** Puts a whole environment back, and answers with how many keys that changed. */
export const rollBack = createServerFn({ method: "POST" })
  .validator((data: Place & { snapshot: string; message: string }) => data)
  .handler(async ({ data: { snapshot, message, ...place } }) => {
    const body = { ...whereOf(place), pit_id: snapshot, rollback_message: message };
    const answer =
      place.kind === "secrets"
        ? await api.secretsRollback.rollbackSecretsToPitId(body)
        : await api.environmentVariablesRollback.rollbackEnvsToPitId(body);
    return answer.operations_performed;
  });
