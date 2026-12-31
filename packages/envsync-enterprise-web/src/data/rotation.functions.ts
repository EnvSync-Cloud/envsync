import type { CreateRotationPolicyRequest } from "@envsync-cloud/envsync-ts-sdk";
import { createServerFn } from "@tanstack/react-start";

import { AppError } from "@shell/lib/app-error";
import { api } from "@shell/server/api.server";
import { readKeys } from "@shell/server/keys.server";

import { type Engine, type Rotation, valuesOf } from "../components/rotation/rotations";
import { readHosts, readRules } from "./password-rules.server";
import { readRotations } from "./rotation.server";

/** Every project's, without a project id. */
export const loadRotations = createServerFn({ method: "POST" })
  .validator((data: { projectId?: string }) => data)
  .handler(async ({ data: { projectId } }) => {
    const [rotations, rules, hosts] = await Promise.all([readRotations(projectId), readRules(), readHosts()]);
    return { rotations: rotations.sort((a, b) => a.key.localeCompare(b.key)), rules, hosts };
  });
export type Rotations = Awaited<ReturnType<typeof loadRotations>>;

export const loadValues = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    const [versions, states] = await Promise.all([
      api.rotation.getRotationVersions(id),
      api.rotation.getRotationStates(id),
    ]);
    return valuesOf(versions, states);
  });

export const loadSecretNames = createServerFn({ method: "POST" })
  .validator((data: { projectId: string; env: string }) => data)
  .handler(async ({ data: { projectId, env } }) => {
    const secrets = await readKeys(projectId, env, "secrets");
    return secrets.map(({ key }) => key).sort((a, b) => a.localeCompare(b));
  });

type Source =
  | { engine: "aws-iam"; iam: string; region: string; accessId: string; accessKey: string }
  | {
      engine: Exclude<Engine, "aws-iam">;
      host: string;
      port: string;
      database: string;
      user: string;
      password: string;
      source: string;
    };
type NewRotation = Pick<Rotation, "projectId" | "env" | "key" | "schedule" | "overlap"> & { from: Source };

function connectionOf(from: Source) {
  if (from.engine === "aws-iam") {
    return {
      iam_user: from.iam.trim(),
      region: from.region.trim(),
      access_key_id: from.accessId.trim(),
      secret_access_key: from.accessKey.trim(),
    };
  }
  return {
    host: from.host.trim(),
    port: Number(from.port),
    database: from.database.trim(),
    admin_user: from.user.trim(),
    admin_password: from.password,
    ...(from.engine === "mongodb" && { auth_database: from.source.trim() || "admin" }),
  };
}

export const createRotation = createServerFn({ method: "POST" })
  .validator((data: NewRotation) => data)
  .handler(async ({ data: { projectId, env, key, schedule, overlap, from } }) => {
    await api.rotation.createRotationPolicy({
      app_id: projectId,
      env_type_id: env,
      variable_key: key,
      engine_type: from.engine as CreateRotationPolicyRequest.engine_type,
      schedule_cron: schedule,
      dual_window_minutes: overlap,
      enabled: true,
      connection_config: connectionOf(from),
    });
  });

export const updateRotation = createServerFn({ method: "POST" })
  .validator((data: { id: string } & Partial<Pick<Rotation, "schedule" | "overlap" | "on">>) => data)
  .handler(async ({ data: { id, schedule, overlap, on } }) => {
    await api.rotation.updateRotationPolicy(id, {
      schedule_cron: schedule,
      dual_window_minutes: overlap,
      enabled: on,
    });
  });

export const deleteRotation = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    await api.rotation.deleteRotationPolicy(id);
  });

export const rotateNow = createServerFn({ method: "POST" })
  .validator((id: string) => id)
  .handler(async ({ data: id }) => {
    try {
      await api.rotation.triggerRotation(id);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      if (error.code === "EGRESS_HOST_BLOCKED") {
        throw new AppError("Its host is not on Allowed Hosts, so EnvSync can't reach the database.", error.status);
      }
      if (error.status >= 500) {
        throw new AppError("The source didn't make a new value, so the old one is still in use.", error.status);
      }
      throw error;
    }
  });
