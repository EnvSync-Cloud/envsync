import "@tanstack/react-start/server-only";
import type { Place } from "@/data/recovery.functions";
import { BATCH, type KeyEdit, type Operation } from "@/lib/keys";

import { api } from "./api.server";
import { adjustSecretNames } from "./session.server";

const whereOf = ({ projectId, envId }: Omit<Place, "kind">) => ({ app_id: projectId, env_type_id: envId });

export function inBatches<T>(items: readonly T[]) {
  const batches: T[][] = [];
  for (let at = 0; at < items.length; at += BATCH) batches.push(items.slice(at, at + BATCH));
  return batches;
}

async function writeOne(place: Place, { key, operation, value = "" }: KeyEdit) {
  const where = whereOf(place);
  const secret = place.kind === "secrets";
  if (operation === "CREATE") {
    const body = { ...where, key, value };
    await (secret ? api.secrets.createSecret(body) : api.environmentVariables.createEnv(body));
  } else if (operation === "UPDATE") {
    const body = { ...where, value };
    await (secret ? api.secrets.updateSecret(key, body) : api.environmentVariables.updateEnv(key, body));
  } else {
    const body = { ...where, key };
    await (secret ? api.secrets.deleteSecret(body) : api.environmentVariables.deleteEnv(body));
  }
}

async function writeMany(place: Place, operation: Operation, edits: KeyEdit[]) {
  const where = whereOf(place);
  const secret = place.kind === "secrets";
  if (operation === "DELETE") {
    const body = { ...where, keys: edits.map(({ key }) => key) };
    await (secret ? api.secrets.deleteBatchSecrets(body) : api.environmentVariables.deleteBatchEnv(body));
    return;
  }
  const body = { ...where, envs: edits.map(({ key, value = "" }) => ({ key, value })) };
  if (operation === "CREATE") {
    await (secret ? api.secrets.batchCreateSecrets(body) : api.environmentVariables.batchCreateEnvs(body));
  } else await (secret ? api.secrets.batchUpdateSecrets(body) : api.environmentVariables.batchUpdateEnvs(body));
}

/** The API takes one kind of change at a time, and up to a hundred keys with it. */
export async function writeKeys(place: Place, edits: KeyEdit[]) {
  for (const operation of ["DELETE", "UPDATE", "CREATE"] as const) {
    const same = edits.filter((edit) => edit.operation === operation);
    for (const batch of inBatches(same)) {
      if (batch.length === 1) await writeOne(place, batch[0]!);
      else await writeMany(place, operation, batch);
    }
  }
  if (place.kind === "secrets") {
    await adjustSecretNames(
      place.projectId,
      place.envId,
      edits.map(({ key, operation }) => ({ key, operation })),
    );
  }
}

export async function openSecrets(where: Omit<Place, "kind">, keys: string[]) {
  const found: { key: string; value: string }[] = [];
  for (const batch of inBatches(keys)) {
    const opened = await api.secrets.revealSecrets({ ...whereOf(where), keys: batch });
    found.push(...opened.map(({ key, value }) => ({ key, value })));
  }
  return found;
}

/** What happened to one key, newest first. For a secret the value is locked text. */
export function readTimeline(place: Place, key: string, limit: number) {
  const body = { ...whereOf(place), key, limit };
  return place.kind === "secrets"
    ? api.secretsPointInTime.getSecretVariableTimeline(key, body)
    : api.environmentVariablesPointInTime.getVariableTimeline(key, body);
}

export async function rollBackOne(place: Place, key: string, snapshot: string, message: string) {
  const body = { ...whereOf(place), pit_id: snapshot, rollback_message: message };
  await (place.kind === "secrets"
    ? api.secretsRollback.rollbackSecretVariableToPitId(key, body)
    : api.environmentVariablesRollback.rollbackVariableToPitId(key, body));
}
